import fs from 'fs'
import path from 'path'
import { app, ipcMain } from 'electron'
import { evaluationsUrl, listOf } from './azureDevOps'
import { boundedCache } from './cache'
import { broadcast, configDir, expandHome, watchConfigFile, writeDefaultConfig } from './config'
import { errorText, gitFor, remoteName } from './gitCore'
import { discoveryState } from './gitWatch'
import {
  azureDenied,
  azureGet,
  azureGetPage,
  forgetAzureTokens,
  gh,
  githubProblem,
  refusedScope,
  refusedToken,
  withAzureToken
} from './pullRequests'
import { readRecords } from './registry'
import { mockReviews } from './reviewMock'
import {
  azureAuthoredItems,
  azureChecks,
  azureConnectionUrl,
  azureIdentitiesUrl,
  azureItemProject,
  azureIterationsUrl,
  azureLastPush,
  azureProjectIds,
  azureMembershipOf,
  azureMembershipUrl,
  azureOrganization,
  azurePoliciesUrl,
  azureRequiredGroups,
  azurePullsUrl,
  createdSince,
  azureRequiredReviewerIds,
  azureReviewItems,
  azureUserId,
  githubAuthoredItems,
  githubReviewItems,
  githubReviewQuery,
  githubReviewTruncated,
  githubSearchSize,
  reviewerPageSize,
  reviewSourcesOf,
  withActivity,
  type AzurePullCriterion,
  type AzureTeam,
  type ReviewSource
} from './reviewItems'
import type {
  ReviewChecks,
  ReviewItem,
  ReviewQueueResult,
  ReviewReload,
  ReviewSeenMap,
  ReviewSourceError
} from './reviewTypes'
import { activeReviewCutoff, presetDirs } from './snowconfig'

const queueTtlMs = 25_000
const errorTtlMs = 10_000
const sourcesTtlMs = 5 * 60_000
const requiredTtlMs = 4 * 60 * 60_000
const requiredRetryMs = 5 * 60_000
const maxAzureInFlight = 8
const identitiesPerCall = 50
const maxPolicyPages = 20
const maxReviewerPages = 10
const maxGroupSearches = 20
const maxSeen = 500
const maxLastPushes = 1000
const settledChecksTtlMs = 5 * 60_000
const noChecksQuietMs = 10 * 60_000

export interface SourceResult {
  items: ReviewItem[]
  mine?: ReviewItem[]
  error?: ReviewSourceError
  notes?: ReviewSourceError[]
}

function dirKey(dir: string): string {
  const resolved = path.resolve(dir)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

async function repoRoots(): Promise<string[]> {
  const { records } = readRecords()
  const dirs = [...records.map((record) => expandHome(record.repo)), ...presetDirs()]
  const unique = new Map(dirs.map((dir) => [dirKey(dir), dir]))
  const roots = new Map<string, string>()
  await Promise.all(
    [...unique.values()].map(async (dir) => {
      const state = await discoveryState(dir).catch(() => null)
      for (const repo of state?.repos ?? []) roots.set(dirKey(repo.common), repo.common)
    })
  )
  return [...roots.values()]
}

async function remoteOf(root: string): Promise<{ cwd: string; remote: string } | null> {
  try {
    const name = await remoteName(root)
    if (!name) return null
    const remote = (await gitFor(root).raw(['remote', 'get-url', name])).trim()
    return remote ? { cwd: root, remote } : null
  } catch {
    return null
  }
}

async function findSources(): Promise<ReviewSource[]> {
  const roots = (await repoRoots()).sort((a, b) => dirKey(a).localeCompare(dirKey(b)))
  const remotes = await Promise.all(roots.map(remoteOf))
  return reviewSourcesOf(remotes.filter((remote) => remote !== null))
}

let sourcesCache: { at: number; sources: Promise<ReviewSource[]> } | null = null

function sources(force: boolean): Promise<ReviewSource[]> {
  if (!force && sourcesCache && Date.now() - sourcesCache.at < sourcesTtlMs)
    return sourcesCache.sources
  const entry = { at: Date.now(), sources: findSources().catch(() => []) }
  sourcesCache = entry
  return entry.sources
}

async function githubSource(host: string): Promise<SourceResult> {
  try {
    const body = JSON.parse(
      await gh([
        'api',
        'graphql',
        '--hostname',
        host,
        '-f',
        `query=${githubReviewQuery(activeReviewCutoff())}`
      ])
    ) as unknown
    const items = githubReviewItems(body, host)
    const mine = githubAuthoredItems(body, host)
    const notes: ReviewSourceError[] = []
    if (githubReviewTruncated(body))
      notes.push({
        source: host,
        error: 'Some review requests may be missing',
        detail: `GitHub found more than ${githubSearchSize} pull requests for a review search, so only the most recently updated are listed.`
      })
    if (githubReviewTruncated(body, ['mine']))
      notes.push({
        source: host,
        error: 'Some of your pull requests may be missing',
        detail: `You have more than ${githubSearchSize} open pull requests, so only the most recently updated are listed.`
      })
    return { items, mine, notes }
  } catch (error) {
    const { error: message, detail } = githubProblem(
      host,
      error,
      'Could not read review requests from GitHub'
    )
    return { items: [], error: { source: host, error: message, detail } }
  }
}

function tolerant<T>(request: Promise<T>, fallback: T): Promise<T> {
  return request.catch(() => fallback)
}

async function expiredToken(origin: string, token: string): Promise<unknown> {
  try {
    await limitedGet(azureConnectionUrl(origin), token)
    return null
  } catch (error) {
    return azureDenied(error) ? refusedToken(error) : null
  }
}

let azureInFlight = 0
const azureWaiting: (() => void)[] = []

function limitedGet(url: string, token: string): Promise<unknown> {
  return limited(() => azureGet(url, token))
}

async function limited<T>(request: () => Promise<T>): Promise<T> {
  if (azureInFlight < maxAzureInFlight) azureInFlight++
  else await new Promise<void>((resolve) => azureWaiting.push(resolve))
  try {
    return await request()
  } finally {
    const next = azureWaiting.shift()
    if (next) next()
    else azureInFlight--
  }
}

const azureUsers = new Map<string, string>()
const azureRequired = new Map<
  string,
  {
    until: number
    projects: string
    groups: AzureTeam[]
    note?: ReviewSourceError
    deniedToken?: string
  }
>()
const projectPolicies = new Map<string, { at: number; ids: string[]; truncated: boolean }>()

function policyKey(origin: string, project: string): string {
  return `${azureOrganization(origin)}\n${project.toLowerCase()}`
}

function projectsKey(projects: string[]): string {
  return [...new Set(projects.map((project) => project.toLowerCase()))].sort().join('\n')
}

function chunked<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

async function readReviewerIds(
  origin: string,
  project: string,
  token: string
): Promise<{ ids: string[]; truncated: boolean }> {
  const ids: string[] = []
  let continuation: string | undefined = undefined
  for (let page = 0; page < maxPolicyPages; page++) {
    const url = azurePoliciesUrl(origin, project, continuation)
    const { body, continuation: next } = await limited(() => azureGetPage(url, token))
    ids.push(...azureRequiredReviewerIds(body))
    if (!next) return { ids, truncated: false }
    continuation = next
  }
  return { ids, truncated: true }
}

async function projectReviewerIds(
  origin: string,
  project: string,
  token: string
): Promise<{ ids: string[]; truncated: boolean }> {
  const key = policyKey(origin, project)
  const cached = projectPolicies.get(key)
  if (cached && Date.now() - cached.at < requiredTtlMs) return cached
  const read = await readReviewerIds(origin, project, token)
  projectPolicies.set(key, { at: Date.now(), ...read })
  return read
}

class ExpiredToken extends Error {
  constructor(readonly refusal: unknown) {
    super('Azure DevOps token expired')
  }
}

class CheckedRefusal extends Error {
  constructor(readonly refusal: unknown) {
    super('Azure DevOps refused every project')
  }
}

interface RequiredLookup {
  groups: AzureTeam[]
  incomplete: string[]
  failed: boolean
}

async function lookupRequiredGroups(
  origin: string,
  projects: string[],
  me: string,
  token: string
): Promise<RequiredLookup> {
  const results = await Promise.allSettled(
    projects.map((project) => projectReviewerIds(origin, project, token))
  )
  const incomplete: string[] = []
  const ids = new Set<string>()
  const refusals: unknown[] = []
  const failures: unknown[] = []
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      if (azureDenied(result.reason)) {
        refusals.push(result.reason)
        return
      }
      failures.push(result.reason)
      const stale = projectPolicies.get(policyKey(origin, projects[i]))
      if (stale) for (const id of stale.ids) ids.add(id)
      incomplete.push(
        `${projects[i]} (${errorText(result.reason)}${stale ? '; using the policies read earlier' : ''})`
      )
      return
    }
    for (const id of result.value.ids) ids.add(id)
    if (result.value.truncated)
      incomplete.push(`${projects[i]} (more than ${maxPolicyPages} pages of policies)`)
  })
  if (refusals.length > 0) {
    const expired = await expiredToken(origin, token)
    if (expired) throw new ExpiredToken(expired)
  }
  if (projects.length > 0 && refusals.length + failures.length === projects.length)
    throw failures.length > 0 ? failures[0] : new CheckedRefusal(refusals[0])
  const failed = failures.length > 0
  ids.delete(me.toLowerCase())
  if (ids.size === 0) return { groups: [], incomplete, failed }
  const memberOf = azureMembershipOf(await limitedGet(azureMembershipUrl(origin, me), token))
  const bodies = await Promise.all(
    chunked([...ids], identitiesPerCall).map((chunk) =>
      limitedGet(azureIdentitiesUrl(origin, chunk), token)
    )
  )
  const groups = new Map<string, AzureTeam>()
  for (const group of bodies.flatMap((body) => azureRequiredGroups(body, memberOf)))
    if (!groups.has(group.id.toLowerCase())) groups.set(group.id.toLowerCase(), group)
  return { groups: [...groups.values()], incomplete, failed }
}

function incompleteNote(origin: string, incomplete: string[]): ReviewSourceError {
  return {
    source: origin,
    error: 'Some required reviewer groups may be missing',
    detail: `Branch policies could not be fully read for ${incomplete.join(', ')}, so pull requests waiting on a required reviewer group there may not be listed.`
  }
}

async function requiredGroups(
  origin: string,
  projects: string[],
  me: string,
  token: string
): Promise<{ groups: AzureTeam[]; note?: ReviewSourceError }> {
  const org = azureOrganization(origin)
  const cached = azureRequired.get(org)
  const key = projectsKey(projects)
  const denied: ReviewSourceError = {
    source: origin,
    error: 'Required reviewer groups unavailable',
    detail:
      'The Azure DevOps credential cannot read branch policies or your group memberships, so pull requests waiting on a required reviewer group are not listed. A personal access token needs the Code (read) and Identity (read) scopes.'
  }
  if (
    cached &&
    cached.projects === key &&
    Date.now() < cached.until &&
    (cached.deniedToken === undefined || cached.deniedToken === token)
  )
    return { groups: cached.groups, note: cached.note }
  try {
    const { groups, incomplete, failed } = await lookupRequiredGroups(origin, projects, me, token)
    const note = incomplete.length > 0 ? incompleteNote(origin, incomplete) : undefined
    const until = Date.now() + (failed ? requiredRetryMs : requiredTtlMs)
    azureRequired.set(org, { until, projects: key, groups, note })
    return { groups, note }
  } catch (error) {
    if (error instanceof ExpiredToken) throw error.refusal
    if (error instanceof CheckedRefusal || azureDenied(error)) {
      const expired = error instanceof CheckedRefusal ? null : await expiredToken(origin, token)
      if (expired) throw expired
      azureRequired.set(org, {
        until: Infinity,
        projects: key,
        groups: [],
        note: denied,
        deniedToken: token
      })
      return { groups: [], note: denied }
    }
    const groups = cached?.groups ?? []
    const known = new Set(cached?.projects.split('\n') ?? [])
    const unread = key.split('\n').filter((project) => project && !known.has(project))
    const note: ReviewSourceError | undefined = !cached
      ? {
          source: origin,
          error: 'Required reviewer groups unavailable',
          detail: `Could not read branch policies or group memberships (${errorText(error)}), so pull requests waiting on a required reviewer group are not listed.`
        }
      : unread.length > 0
        ? incompleteNote(
            origin,
            unread.map((project) => `${project} (${errorText(error)})`)
          )
        : cached.note
    azureRequired.set(org, { until: Date.now() + requiredRetryMs, projects: key, groups, note })
    return { groups, note }
  }
}

async function azureMe(origin: string, token: string): Promise<string> {
  const org = azureOrganization(origin)
  const cached = azureUsers.get(org)
  if (cached) return cached
  const me = azureUserId(
    await limitedGet(azureConnectionUrl(origin), token).catch((error: unknown) => {
      throw azureDenied(error) ? refusedToken(error) : error
    })
  )
  if (!me) throw new Error('Azure DevOps did not say who is signed in')
  azureUsers.set(org, me)
  return me
}

const lastPushes = boundedCache<string>(maxLastPushes)
const settledChecks = boundedCache<{ at: number; checks: ReviewChecks | null }>(maxLastPushes)

async function lastPush(item: ReviewItem, token: string): Promise<string> {
  const key = `${item.key}@${item.headSha}`
  const cached = lastPushes.get(key)
  if (cached !== undefined) return cached
  const at = await tolerant(limitedGet(azureIterationsUrl(item), token).then(azureLastPush), '')
  if (at) lastPushes.set(key, at)
  return at
}

async function checksOf(
  item: ReviewItem,
  projectIds: Map<string, string>,
  pushed: Promise<string>,
  token: string
): Promise<ReviewChecks | null> {
  const projectId = projectIds.get(azureItemProject(item))
  if (!projectId) return null
  const key = `${item.key}@${item.headSha}`
  const settled = settledChecks.get(key)
  if (settled && Date.now() - settled.at < settledChecksTtlMs) return settled.checks
  const checks = await limitedGet(evaluationsUrl(item.source, projectId, item.number), token)
    .then(azureChecks)
    .catch(() => undefined)
  if (checks === undefined) {
    settledChecks.delete(key)
    return null
  }
  if (checks === 'passed' || (checks === null && quietSince(await pushed))) {
    settledChecks.set(key, { at: Date.now(), checks })
  } else settledChecks.delete(key)
  return checks
}

function quietSince(pushedAt: string): boolean {
  const at = Date.parse(pushedAt)
  return !Number.isNaN(at) && Date.now() - at > noChecksQuietMs
}

function withAzureDetails(
  items: ReviewItem[],
  projectIds: Map<string, string>,
  token: string
): Promise<ReviewItem[]> {
  return Promise.all(
    items.map(async (item) => {
      const pushed = lastPush(item, token)
      const [at, checks] = await Promise.all([pushed, checksOf(item, projectIds, pushed, token)])
      return { ...withActivity(item, at), checks }
    })
  )
}

interface ReviewerPulls {
  pulls: ReturnType<typeof listOf>
  truncated: boolean
}

async function reviewerPulls(
  origin: string,
  reviewerId: string,
  token: string,
  since: Date | null,
  criterion: AzurePullCriterion = 'reviewerId'
): Promise<ReviewerPulls> {
  const pulls: ReturnType<typeof listOf> = []
  for (let page = 0; page < maxReviewerPages; page++) {
    const batch = listOf(
      await limitedGet(
        azurePullsUrl(origin, criterion, reviewerId, since, page * reviewerPageSize),
        token
      )
    )
    pulls.push(...createdSince(batch, since))
    if (batch.length < reviewerPageSize) return { pulls, truncated: false }
  }
  return { pulls, truncated: true }
}

async function azureItems(
  origin: string,
  projects: string[],
  token: string
): Promise<SourceResult> {
  const me = await azureMe(origin, token)
  const since = activeReviewCutoff()
  const mine = await reviewerPulls(origin, me, token, since).catch(async (error: unknown) => {
    if (!azureDenied(error)) throw error
    throw (await expiredToken(origin, token)) ?? refusedScope(error)
  })
  const authoredLookup = reviewerPulls(origin, me, token, null, 'creatorId').catch(
    (error: unknown) => (azureDenied(error) ? ('denied' as const) : errorText(error))
  )
  const { groups, note } = await requiredGroups(origin, projects, me, token)
  const searched = groups.slice(0, maxGroupSearches)
  const answers = await Promise.all(
    searched.map((group) =>
      reviewerPulls(origin, group.id, token, since).catch((error: unknown) =>
        azureDenied(error) ? ('denied' as const) : null
      )
    )
  )
  const authored = await authoredLookup
  if (answers.includes('denied') || authored === 'denied') {
    const expired = await expiredToken(origin, token)
    if (expired) throw expired
  }
  const others = answers.map((answer) => (answer === 'denied' ? null : answer))
  const pulls = [...mine.pulls, ...others.flatMap((list) => list?.pulls ?? [])]
  const projectIds = azureProjectIds([
    ...pulls,
    ...(typeof authored === 'string' ? [] : authored.pulls)
  ])
  const [items, mineItems] = await Promise.all([
    withAzureDetails(azureReviewItems(origin, pulls, me, groups), projectIds, token),
    typeof authored === 'string'
      ? []
      : withAzureDetails(azureAuthoredItems(origin, authored.pulls, me), projectIds, token)
  ])
  const notes: ReviewSourceError[] = note ? [note] : []
  if (typeof authored === 'string')
    notes.push({
      source: origin,
      error: 'Your pull requests could not be read',
      detail:
        authored === 'denied'
          ? 'The Azure DevOps credential cannot search pull requests by creator.'
          : authored
    })
  else if (authored.truncated)
    notes.push({
      source: origin,
      error: 'Some of your pull requests may be missing',
      detail: `You have more than ${maxReviewerPages * reviewerPageSize} active pull requests, so the rest are not listed.`
    })
  if (groups.length > searched.length)
    notes.push({
      source: origin,
      error: 'Some group requests may be missing',
      detail: `You are in ${groups.length} required reviewer groups; only the first ${maxGroupSearches} are searched, so pull requests waiting only on the others are not listed.`
    })
  if (mine.truncated || others.some((list) => list?.truncated))
    notes.push({
      source: origin,
      error: 'Some review requests may be missing',
      detail: `A reviewer search returned more than ${maxReviewerPages * reviewerPageSize} active pull requests, so the rest are not listed.`
    })
  const failed = others.filter((list) => list === null).length
  if (failed > 0)
    notes.push({
      source: origin,
      error: 'Some group requests could not be read',
      detail: `${failed} of ${groups.length} required reviewer group lookups failed, so pull requests waiting on them may be missing until a later sweep.`
    })
  return { items, mine: mineItems, notes }
}

async function azureSource(source: ReviewSource & { kind: 'azure' }): Promise<SourceResult> {
  try {
    const result = await withAzureToken(source.cwd, source.origin, source.remote, (token) =>
      azureItems(source.origin, source.projects, token)
    )
    if (result.ok) return result.value
    return {
      items: [],
      error: { source: source.origin, error: result.error, detail: result.detail }
    }
  } catch (error) {
    return {
      items: [],
      error: {
        source: source.origin,
        error: 'Could not read review requests from Azure DevOps',
        detail: errorText(error)
      }
    }
  }
}

interface CachedSource {
  until: number
  result: Promise<SourceResult>
}

const sourceResults = new Map<string, CachedSource>()
export interface LastGood {
  at: number
  result: SourceResult
}

const lastGood = new Map<string, LastGood>()

export function readAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'less than a minute ago'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

export function withLastGood(
  result: SourceResult,
  previous?: LastGood,
  now = Date.now()
): SourceResult {
  if (!result.error || !previous) return result
  return {
    items: previous.result.items,
    mine: previous.result.mine,
    notes: previous.result.notes,
    error: {
      ...result.error,
      detail:
        `${result.error.detail ?? ''}\n\nShowing the pull requests from the last successful read, ${readAge(now - previous.at)}.`.trim()
    }
  }
}

function sourceKey(source: ReviewSource): string {
  return source.kind === 'github'
    ? `github:${source.host}`
    : `azure:${azureOrganization(source.origin)}`
}

function sourceResult(source: ReviewSource, force: boolean): Promise<SourceResult> {
  const key = sourceKey(source)
  const cached = sourceResults.get(key)
  if (!force && cached && Date.now() < cached.until) return cached.result
  const read = source.kind === 'github' ? githubSource(source.host) : azureSource(source)
  const entry: CachedSource = {
    until: Infinity,
    result: read.then((result) => {
      if (!result.error) lastGood.set(key, { at: Date.now(), result })
      return withLastGood(result, lastGood.get(key))
    })
  }
  sourceResults.set(key, entry)
  void entry.result.then((result) => {
    entry.until = Date.now() + (result.error ? errorTtlMs : queueTtlMs)
  })
  return entry.result
}

export async function reviewQueue(reload: ReviewReload): Promise<ReviewQueueResult> {
  const force = reload !== 'cached'
  if (reload === 'refresh') {
    forgetAzureTokens()
    azureUsers.clear()
    azureRequired.clear()
    projectPolicies.clear()
    settledChecks.clear()
    lastGood.clear()
  }
  const listed = await sources(force)
  const keys = new Set(listed.map(sourceKey))
  for (const key of sourceResults.keys()) if (!keys.has(key)) sourceResults.delete(key)
  for (const key of lastGood.keys()) if (!keys.has(key)) lastGood.delete(key)
  const results = await Promise.all(listed.map((source) => sourceResult(source, force)))
  const mock =
    !app.isPackaged && process.env.SNOW_REVIEW_MOCK
      ? mockReviews()
      : { items: [], mine: [], errors: [] }
  return {
    items: [...results.flatMap((result) => result.items), ...mock.items],
    mine: [...results.flatMap((result) => result.mine ?? []), ...mock.mine],
    errors: [
      ...results.flatMap((result) => [
        ...(result.error ? [result.error] : []),
        ...(result.notes ?? [])
      ]),
      ...mock.errors
    ],
    at: Date.now()
  }
}

export function reviewsPath(): string {
  return path.join(configDir(), 'reviews.json')
}

export function parseSeen(raw: unknown): ReviewSeenMap {
  const seen: ReviewSeenMap = Object.create(null)
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).seen : null
  if (!source || typeof source !== 'object' || Array.isArray(source)) return seen
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const { headSha, at } = value as Record<string, unknown>
    if (typeof headSha !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) continue
    seen[key] = { headSha, at }
  }
  return seen
}

export function withSeen(
  seen: ReviewSeenMap,
  key: string,
  headSha: string,
  at: number
): ReviewSeenMap {
  const entries = Object.entries({ ...seen, [key]: { headSha, at } })
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, maxSeen)
  return Object.assign(Object.create(null) as ReviewSeenMap, Object.fromEntries(entries))
}

function readSeen(): ReviewSeenMap {
  try {
    return parseSeen(JSON.parse(fs.readFileSync(reviewsPath(), 'utf8')))
  } catch {
    return Object.create(null)
  }
}

function markSeen(key: string, headSha: string): void {
  const file = reviewsPath()
  let raw: unknown = null
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return
  }
  const current = parseSeen(raw)
  if (current[key]?.headSha === headSha) return
  const seen = withSeen(current, key, headSha, Date.now())
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify({ seen }, null, 2)}\n`)
  } catch {
    return
  }
}

let stopWatching: (() => void) | null = null

export function disposeReviewWatcher(): void {
  stopWatching?.()
  stopWatching = null
}

export function registerReviewHandlers(): void {
  writeDefaultConfig(reviewsPath(), `${JSON.stringify({ seen: {} }, null, 2)}\n`)
  stopWatching = watchConfigFile(reviewsPath(), () => broadcast('reviews:seenChanged', readSeen()))
  ipcMain.handle('reviews:list', (_event, reload: unknown) =>
    reviewQueue(reload === 'recheck' || reload === 'refresh' ? reload : 'cached')
  )
  ipcMain.handle('reviews:seen', () => readSeen())
  ipcMain.handle('reviews:markSeen', (_event, key: unknown, headSha: unknown) => {
    if (typeof key !== 'string' || !key || typeof headSha !== 'string') return
    markSeen(key, headSha)
  })
}

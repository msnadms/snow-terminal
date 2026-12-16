import fs from 'fs'
import path from 'path'
import { app, ipcMain } from 'electron'
import { listOf } from './azureDevOps'
import { boundedCache } from './cache'
import { broadcast, configDir, expandHome, watchConfigFile, writeDefaultConfig } from './config'
import { errorText, gitFor, remoteName } from './gitCore'
import { discoveryState } from './gitWatch'
import { azureGet, gh, withAzureToken } from './pullRequests'
import { readRecords } from './registry'
import { mockReviews } from './reviewMock'
import {
  azureConnectionUrl,
  azureIterationsUrl,
  azureLastPush,
  azureOrganization,
  azureReviewerPullsUrl,
  azureReviewItems,
  azureTeamsOf,
  azureTeamsUrl,
  azureUserId,
  githubReviewItems,
  githubReviewQuery,
  reviewSourcesOf,
  withActivity,
  type AzureTeam,
  type ReviewSource
} from './reviewItems'
import type { ReviewItem, ReviewQueueResult, ReviewSeenMap, ReviewSourceError } from './reviewTypes'
import { presetDirs } from './snowconfig'

const queueTtlMs = 25_000
const errorTtlMs = 10_000
const sourcesTtlMs = 5 * 60_000
const maxTeams = 20
const maxSeen = 500
const maxLastPushes = 1000

interface SourceResult {
  items: ReviewItem[]
  error?: ReviewSourceError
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
  const remotes = await Promise.all((await repoRoots()).map(remoteOf))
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

function githubError(host: string, error: unknown): ReviewSourceError {
  const message = errorText(error)
  if (message === 'gh-missing')
    return {
      source: host,
      error: 'GitHub CLI not found',
      detail: 'snow reads GitHub pull requests through gh. Install it and run gh auth login.'
    }
  if (/auth login|not logged in|authentication|bad credentials/i.test(message))
    return {
      source: host,
      error: 'Not signed in to GitHub',
      detail: `Run gh auth login${host === 'github.com' ? '' : ` --hostname ${host}`}.`
    }
  return { source: host, error: 'Could not read review requests from GitHub', detail: message }
}

async function githubSource(host: string): Promise<SourceResult> {
  try {
    const body = JSON.parse(
      await gh(['api', 'graphql', '--hostname', host, '-f', `query=${githubReviewQuery}`])
    ) as unknown
    return { items: githubReviewItems(body, host) }
  } catch (error) {
    return { items: [], error: githubError(host, error) }
  }
}

function tolerant<T>(request: Promise<T>, fallback: T): Promise<T> {
  return request.catch(() => fallback)
}

const azureUsers = new Map<string, string>()
const azureTeams = new Map<string, AzureTeam[]>()

async function azureIdentity(
  origin: string,
  token: string
): Promise<{ me: string; teams: AzureTeam[] | null }> {
  let me = azureUsers.get(origin)
  if (!me) {
    me = azureUserId(await azureGet(azureConnectionUrl(origin), token)) ?? undefined
    if (!me) throw new Error('Azure DevOps did not say who is signed in')
    azureUsers.set(origin, me)
  }
  let teams = azureTeams.get(origin) ?? null
  if (!teams) {
    teams = await tolerant<AzureTeam[] | null>(
      azureGet(azureTeamsUrl(origin), token).then(azureTeamsOf),
      null
    )
    if (teams) azureTeams.set(origin, teams)
  }
  return { me, teams }
}

const lastPushes = boundedCache<string>(maxLastPushes)

function withLastPush(items: ReviewItem[], token: string): Promise<ReviewItem[]> {
  return Promise.all(
    items.map(async (item) => {
      const key = `${item.key}@${item.headSha}`
      const cached = lastPushes.get(key)
      if (cached !== undefined) return withActivity(item, cached)
      const at = await tolerant(azureGet(azureIterationsUrl(item), token).then(azureLastPush), '')
      if (at) lastPushes.set(key, at)
      return withActivity(item, at)
    })
  )
}

async function azureItems(origin: string, token: string): Promise<SourceResult> {
  const { me, teams } = await azureIdentity(origin, token)
  const ids = [me, ...(teams ?? []).slice(0, maxTeams).map((team) => team.id)]
  const lists = await Promise.all(
    ids.map((id, index) => {
      const request = azureGet(azureReviewerPullsUrl(origin, id), token).then(listOf)
      return index === 0 ? request : tolerant(request, [])
    })
  )
  const items = await withLastPush(azureReviewItems(origin, lists.flat(), me, teams ?? []), token)
  if (teams) return { items }
  return {
    items,
    error: {
      source: origin,
      error: 'Team requests unavailable',
      detail:
        'The Azure DevOps credential cannot read your teams, so only requests made to you directly are listed. A personal access token needs the Project and Team (read) scope.'
    }
  }
}

async function azureSource(source: ReviewSource & { kind: 'azure' }): Promise<SourceResult> {
  try {
    const result = await withAzureToken(source.cwd, source.origin, source.remote, (token) =>
      azureItems(source.origin, token)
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
  at: number
  failed: boolean
  result: Promise<SourceResult>
}

const sourceResults = new Map<string, CachedSource>()

function sourceKey(source: ReviewSource): string {
  return source.kind === 'github'
    ? `github:${source.host}`
    : `azure:${azureOrganization(source.origin)}`
}

function sourceResult(source: ReviewSource, force: boolean): Promise<SourceResult> {
  const key = sourceKey(source)
  const cached = sourceResults.get(key)
  const ttl = cached?.failed ? errorTtlMs : queueTtlMs
  if (!force && cached && Date.now() - cached.at < ttl) return cached.result
  const entry: CachedSource = {
    at: Date.now(),
    failed: false,
    result: source.kind === 'github' ? githubSource(source.host) : azureSource(source)
  }
  sourceResults.set(key, entry)
  void entry.result.then((result) => {
    entry.at = Date.now()
    entry.failed = result.error !== undefined
  })
  return entry.result
}

export async function reviewQueue(force: boolean): Promise<ReviewQueueResult> {
  if (force) {
    azureUsers.clear()
    azureTeams.clear()
  }
  const listed = await sources(force)
  const keys = new Set(listed.map(sourceKey))
  for (const key of sourceResults.keys()) if (!keys.has(key)) sourceResults.delete(key)
  const results = await Promise.all(listed.map((source) => sourceResult(source, force)))
  const mock =
    !app.isPackaged && process.env.SNOW_REVIEW_MOCK ? mockReviews() : { items: [], errors: [] }
  return {
    items: [...results.flatMap((result) => result.items), ...mock.items],
    errors: [...results.flatMap((result) => (result.error ? [result.error] : [])), ...mock.errors],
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
  ipcMain.handle('reviews:list', (_event, force: unknown) => reviewQueue(force === true))
  ipcMain.handle('reviews:seen', () => readSeen())
  ipcMain.handle('reviews:markSeen', (_event, key: unknown, headSha: unknown) => {
    if (typeof key !== 'string' || !key || typeof headSha !== 'string') return
    markSeen(key, headSha)
  })
}

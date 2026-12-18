import {
  azureRepoOf,
  checksRollup,
  ciPolicy,
  listOf,
  policyChecks,
  projectIdOf
} from './azureDevOps'
import { webUrl } from './forge'
import { githubFailure, githubRepoOf } from './github'
import type { ReviewChecks, ReviewItem, ReviewRequest, ReviewVerdict } from './reviewTypes'

type Json = Record<string, unknown>

export type ReviewSource =
  | { kind: 'github'; host: string }
  | { kind: 'azure'; origin: string; cwd: string; remote: string; projects: string[] }

export interface AzureTeam {
  id: string
  name: string
}

function record(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

function nodes(value: unknown): Json[] {
  const list = record(value)?.nodes
  if (!Array.isArray(list)) return []
  return list.map(record).filter((item): item is Json => item !== null)
}

function list(value: unknown): Json[] {
  if (!Array.isArray(value)) return []
  return value.map(record).filter((item): item is Json => item !== null)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function sameId(a: unknown, b: string): boolean {
  return typeof a === 'string' && a !== '' && a.toLowerCase() === b.toLowerCase()
}

function isoTime(value: unknown): string {
  const time = Date.parse(text(value))
  return Number.isNaN(time) ? '' : new Date(time).toISOString()
}

function latest(times: string[]): string {
  return times.reduce((best, time) => (time > best ? time : best), '')
}

export function azureOrganization(origin: string): string {
  const url = new URL(origin)
  const host = url.hostname.toLowerCase()
  const name =
    host === 'dev.azure.com' ? (url.pathname.split('/').find(Boolean) ?? '') : host.split('.')[0]
  return `https://dev.azure.com/${name.toLowerCase()}`
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function reviewSourcesOf(remotes: { cwd: string; remote: string }[]): ReviewSource[] {
  const github = new Map<string, ReviewSource>()
  const azure = new Map<string, ReviewSource & { kind: 'azure' }>()
  for (const { cwd, remote } of remotes) {
    const url = webUrl(remote)
    if (!url) continue
    const azureRepo = azureRepoOf(url)
    if (azureRepo) {
      const key = azureOrganization(azureRepo.origin)
      const existing = azure.get(key)
      const projects = existing?.projects ?? []
      const project = decoded(azureRepo.project)
      if (!projects.some((known) => known.toLowerCase() === project.toLowerCase()))
        projects.push(project)
      if (!existing || (!existing.remote.startsWith('https://') && remote.startsWith('https://')))
        azure.set(key, { kind: 'azure', origin: azureRepo.origin, cwd, remote, projects })
      continue
    }
    const githubRepo = githubRepoOf(url)
    if (githubRepo && !github.has(githubRepo.host))
      github.set(githubRepo.host, { kind: 'github', host: githubRepo.host })
  }
  return [...github.values(), ...azure.values()]
}

export const githubSearchSize = 50

const githubPullFragment = `fragment pull on PullRequest { number title url isDraft updatedAt headRefOid reviewDecision
author { login }
repository { nameWithOwner }
reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on Team { name } } } }
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }`

export function githubReviewQuery(since: Date): string {
  const open = 'is:pr is:open archived:false sort:updated-desc'
  const filter = `${open} created:>=${since.toISOString().slice(0, 10)}`
  return `query {
direct: search(query: "${filter} user-review-requested:@me", type: ISSUE, first: ${githubSearchSize}) { issueCount nodes { ...pull } }
requested: search(query: "${filter} review-requested:@me", type: ISSUE, first: ${githubSearchSize}) { issueCount nodes { ...pull } }
mine: search(query: "${open} author:@me", type: ISSUE, first: ${githubSearchSize}) { issueCount nodes { ...pull } }
}
${githubPullFragment}`
}

const rollupStates: Record<string, ReviewChecks> = {
  SUCCESS: 'passed',
  PENDING: 'pending',
  EXPECTED: 'pending',
  FAILURE: 'failed',
  ERROR: 'failed'
}

function githubChecks(pull: Json): ReviewChecks | null {
  const commit = record(nodes(pull.commits)[0]?.commit)
  const state = text(record(commit?.statusCheckRollup)?.state)
  return rollupStates[state] ?? null
}

function githubTeams(pull: Json): string[] {
  return nodes(pull.reviewRequests)
    .map((request) => record(request.requestedReviewer))
    .filter((reviewer) => reviewer?.__typename === 'Team')
    .map((reviewer) => text(reviewer?.name))
    .filter(Boolean)
}

type GithubSearch = 'direct' | 'requested' | 'mine'

export function githubReviewTruncated(
  body: unknown,
  searches: GithubSearch[] = ['direct', 'requested']
): boolean {
  const data = record(record(body)?.data)
  return searches.some((name) => {
    const search = data?.[name]
    const count = record(search)?.issueCount
    const returned = record(search)?.nodes
    return typeof count === 'number' && count > (Array.isArray(returned) ? returned.length : 0)
  })
}

const reviewDecisions: Record<string, ReviewVerdict> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes',
  REVIEW_REQUIRED: 'waiting'
}

function githubItem(pull: Json, host: string, url: string, number: number): ReviewItem {
  const repo = text(record(pull.repository)?.nameWithOwner)
  return {
    key: `github:${host}/${repo}#${number}`,
    forge: 'github',
    source: host,
    repo,
    number,
    title: text(pull.title),
    author: text(record(pull.author)?.login),
    url,
    headSha: text(pull.headRefOid),
    draft: pull.isDraft === true,
    activityAt: isoTime(pull.updatedAt),
    requests: [],
    checks: githubChecks(pull)
  }
}

function githubPulls(
  pulls: Json[],
  build: (pull: Json, url: string, number: number) => ReviewItem
): ReviewItem[] {
  const items = new Map<string, ReviewItem>()
  for (const pull of pulls) {
    const url = text(pull.url)
    if (!url.startsWith('https://') || typeof pull.number !== 'number' || items.has(url)) continue
    items.set(url, build(pull, url, pull.number))
  }
  return [...items.values()]
}

export function githubReviewItems(body: unknown, host: string): ReviewItem[] {
  const root = record(body)
  const data = record(root?.data)
  if (!record(data?.direct) && !record(data?.requested)) throw new Error(githubFailure(root))
  const direct = new Set(nodes(data?.direct).map((pull) => text(pull.url)))
  return githubPulls([...nodes(data?.direct), ...nodes(data?.requested)], (pull, url, number) => {
    const requests: ReviewRequest[] = direct.has(url)
      ? [{ kind: 'you' }]
      : (githubTeams(pull).length ? githubTeams(pull) : ['a team']).map((team) => ({
          kind: 'team',
          team
        }))
    return { ...githubItem(pull, host, url, number), requests }
  })
}

export function githubAuthoredItems(body: unknown, host: string): ReviewItem[] {
  const data = record(record(body)?.data)
  return githubPulls(nodes(data?.mine), (pull, url, number) => ({
    ...githubItem(pull, host, url, number),
    verdict: reviewDecisions[text(pull.reviewDecision)] ?? null
  }))
}

export function azureConnectionUrl(origin: string): string {
  return `${origin}/_apis/connectionData`
}

const requiredReviewersPolicy = 'fd2167ab-b0be-447a-8ec8-39368250530e'

export function azurePoliciesUrl(origin: string, project: string, continuation?: string): string {
  const page = continuation ? `&continuationToken=${encodeURIComponent(continuation)}` : ''
  return `${origin}/${encodeURIComponent(project)}/_apis/policy/configurations?policyType=${requiredReviewersPolicy}&$top=500${page}&api-version=7.1`
}

export const reviewerPageSize = 100

export type AzurePullCriterion = 'reviewerId' | 'creatorId'

export function azurePullsUrl(
  origin: string,
  criterion: AzurePullCriterion,
  id: string,
  since: Date | null,
  skip = 0
): string {
  const page = skip > 0 ? `&$skip=${skip}` : ''
  const created = since
    ? `&searchCriteria.minTime=${encodeURIComponent(since.toISOString())}&searchCriteria.queryTimeRangeType=created`
    : ''
  return `${origin}/_apis/git/pullrequests?searchCriteria.${criterion}=${encodeURIComponent(id)}&searchCriteria.status=active${created}&$top=${reviewerPageSize}${page}&api-version=7.1`
}

export function createdSince(pulls: Json[], since: Date | null): Json[] {
  if (!since) return pulls
  return pulls.filter((pull) => {
    const created = Date.parse(text(pull.creationDate))
    return Number.isNaN(created) || created >= since.getTime()
  })
}

export function azureUserId(body: unknown): string | null {
  const id = text(record(record(body)?.authenticatedUser)?.id)
  return id || null
}

export function azureRequiredReviewerIds(body: unknown): string[] {
  const ids = list(record(body)?.value)
    .filter((policy) => policy.isEnabled !== false && policy.isDeleted !== true)
    .filter((policy) => sameId(record(policy.type)?.id, requiredReviewersPolicy))
    .flatMap((policy) => {
      const required = record(policy.settings)?.requiredReviewerIds
      return Array.isArray(required) ? required.map(text) : []
    })
  return [...new Set(ids.filter(Boolean).map((id) => id.toLowerCase()))]
}

function groupName(displayName: string): string {
  return displayName.replace(/^\[[^\]]*\]\\/, '')
}

function identityOrigin(origin: string): string {
  return azureOrganization(origin).replace('https://dev.azure.com/', 'https://vssps.dev.azure.com/')
}

export function azureMembershipUrl(origin: string, me: string): string {
  return `${identityOrigin(origin)}/_apis/identities?identityIds=${encodeURIComponent(me)}&queryMembership=expandedUp&api-version=7.1`
}

export function azureIdentitiesUrl(origin: string, ids: string[]): string {
  return `${identityOrigin(origin)}/_apis/identities?identityIds=${ids.map(encodeURIComponent).join(',')}&api-version=7.1`
}

function descriptorText(value: unknown): string {
  if (typeof value === 'string') return value
  const descriptor = record(value)
  const type = text(descriptor?.identityType)
  const identifier = text(descriptor?.identifier)
  return type && identifier ? `${type};${identifier}` : ''
}

export function azureMembershipOf(body: unknown): string[] {
  const identity = list(record(body)?.value)[0]
  if (!identity) throw new Error('Azure DevOps did not return your identity')
  const memberOf = Array.isArray(identity.memberOf) ? identity.memberOf : []
  return [...new Set(memberOf.map(descriptorText).filter(Boolean))]
}

export function azureRequiredGroups(identities: unknown, memberOf: string[]): AzureTeam[] {
  const mine = new Set(memberOf.map((descriptor) => descriptor.toLowerCase()))
  const groups = new Map<string, AzureTeam>()
  for (const identity of list(record(identities)?.value)) {
    if (identity.isContainer === false || identity.isActive === false) continue
    if (!mine.has(descriptorText(identity.descriptor).toLowerCase())) continue
    const id = text(identity.id)
    const name = groupName(text(identity.providerDisplayName) || text(identity.customDisplayName))
    if (id && !/Valid Users$/i.test(name) && !groups.has(id.toLowerCase()))
      groups.set(id.toLowerCase(), { id, name })
  }
  return [...groups.values()]
}

function answered(reviewer: Json): boolean {
  return (typeof reviewer.vote === 'number' && reviewer.vote !== 0) || reviewer.hasDeclined === true
}

function votedForGroup(reviewer: Json): boolean {
  return Array.isArray(reviewer.votedFor) && reviewer.votedFor.length > 0
}

function azureItem(origin: string, pull: Json): ReviewItem | null {
  const number = pull.pullRequestId
  if (typeof number !== 'number' || pull.status !== 'active') return null
  const repository = record(pull.repository)
  const project = text(record(repository?.project)?.name)
  const name = text(repository?.name)
  if (!project || !name) return null
  return {
    key: `azure:${azureOrganization(origin)}/${project}/${name}#${number}`,
    forge: 'azure',
    source: origin,
    repo: `${project}/${name}`,
    number,
    title: text(pull.title),
    author: text(record(pull.createdBy)?.displayName),
    url: `${origin}/${encodeURIComponent(project)}/_git/${encodeURIComponent(name)}/pullrequest/${number}`,
    headSha: text(record(pull.lastMergeSourceCommit)?.commitId),
    draft: pull.isDraft === true,
    activityAt: isoTime(pull.creationDate),
    requests: [],
    checks: null
  }
}

export function azureVerdict(pull: Json): ReviewVerdict {
  const reviewers = list(pull.reviewers)
  const votes = reviewers.map((reviewer) => (typeof reviewer.vote === 'number' ? reviewer.vote : 0))
  if (votes.some((vote) => vote < 0)) return 'changes'
  const required = reviewers.filter((reviewer) => reviewer.isRequired === true)
  const approves = (reviewer: Json): boolean =>
    typeof reviewer.vote === 'number' && reviewer.vote >= 5
  return reviewers.some(approves) && required.every(approves) ? 'approved' : 'waiting'
}

export function azureAuthoredItems(origin: string, pulls: Json[], me: string): ReviewItem[] {
  const items = new Map<string, ReviewItem>()
  for (const pull of pulls) {
    if (!sameId(record(pull.createdBy)?.id, me)) continue
    const item = azureItem(origin, pull)
    if (!item || items.has(item.key)) continue
    items.set(item.key, { ...item, verdict: azureVerdict(pull) })
  }
  return [...items.values()]
}

export function azureReviewItems(
  origin: string,
  pulls: Json[],
  me: string,
  teams: AzureTeam[]
): ReviewItem[] {
  const items = new Map<string, ReviewItem>()
  for (const pull of pulls) {
    if (sameId(record(pull.createdBy)?.id, me)) continue
    const item = azureItem(origin, pull)
    if (!item || items.has(item.key)) continue
    const key = item.key

    const reviewers = list(pull.reviewers)
    const mine = reviewers.find((reviewer) => sameId(reviewer.id, me))
    const teamEntries = reviewers.filter((reviewer) =>
      teams.some((team) => sameId(reviewer.id, team.id))
    )
    const direct = mine !== undefined && !votedForGroup(mine)
    const requests: ReviewRequest[] = direct ? [{ kind: 'you' }] : []
    for (const entry of teamEntries) {
      const team = teams.find((candidate) => sameId(entry.id, candidate.id))
      requests.push({ kind: 'team', team: groupName(text(entry.displayName)) || team?.name || '' })
    }
    if (requests.length === 0) continue

    if (mine !== undefined && answered(mine)) continue
    if (!direct && teamEntries.every(answered)) continue

    items.set(key, { ...item, requests })
  }
  return [...items.values()]
}

export function azureIterationsUrl(item: ReviewItem): string {
  const slash = item.repo.indexOf('/')
  const project = encodeURIComponent(item.repo.slice(0, slash))
  const name = encodeURIComponent(item.repo.slice(slash + 1))
  return `${item.source}/${project}/_apis/git/repositories/${name}/pullRequests/${item.number}/iterations?api-version=7.1`
}

export function azureProjectIds(pulls: Json[]): Map<string, string> {
  const ids = new Map<string, string>()
  for (const pull of pulls) {
    const name = text(record(record(pull.repository)?.project)?.name)
    const id = projectIdOf(pull)
    if (name && id) ids.set(name.toLowerCase(), id)
  }
  return ids
}

export function azureItemProject(item: ReviewItem): string {
  return item.repo.slice(0, item.repo.indexOf('/')).toLowerCase()
}

export function azureChecks(body: unknown): ReviewChecks | null {
  return checksRollup(policyChecks(listOf(body).filter(ciPolicy)))
}

export function azureLastPush(body: unknown): string {
  return latest(list(record(body)?.value).map((iteration) => isoTime(iteration.createdDate)))
}

export function withActivity(item: ReviewItem, at: string): ReviewItem {
  const activityAt = latest([item.activityAt, at])
  return activityAt === item.activityAt ? item : { ...item, activityAt }
}

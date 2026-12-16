import { azureRepoOf } from './azureDevOps'
import { webUrl } from './forge'
import { githubFailure, githubRepoOf } from './github'
import type { ReviewChecks, ReviewItem, ReviewRequest } from './reviewTypes'

type Json = Record<string, unknown>

export type ReviewSource =
  { kind: 'github'; host: string } | { kind: 'azure'; origin: string; cwd: string; remote: string }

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
      if (!existing || (!existing.remote.startsWith('https://') && remote.startsWith('https://')))
        azure.set(key, { kind: 'azure', origin: azureRepo.origin, cwd, remote })
      continue
    }
    const githubRepo = githubRepoOf(url)
    if (githubRepo && !github.has(githubRepo.host))
      github.set(githubRepo.host, { kind: 'github', host: githubRepo.host })
  }
  return [...github.values(), ...azure.values()]
}

const searchFilter = 'is:pr is:open archived:false'

export const githubReviewQuery = `query {
direct: search(query: "${searchFilter} user-review-requested:@me", type: ISSUE, first: 50) { nodes { ...pull } }
requested: search(query: "${searchFilter} review-requested:@me", type: ISSUE, first: 50) { nodes { ...pull } }
}
fragment pull on PullRequest { number title url isDraft updatedAt headRefOid
author { login }
repository { nameWithOwner }
reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on Team { name } } } }
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }`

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

export function githubReviewItems(body: unknown, host: string): ReviewItem[] {
  const root = record(body)
  const data = record(root?.data)
  if (!record(data?.direct) && !record(data?.requested)) throw new Error(githubFailure(root))
  const direct = new Set(nodes(data?.direct).map((pull) => text(pull.url)))
  const items = new Map<string, ReviewItem>()
  for (const pull of [...nodes(data?.direct), ...nodes(data?.requested)]) {
    const url = text(pull.url)
    if (!url.startsWith('https://') || typeof pull.number !== 'number' || items.has(url)) continue
    const repo = text(record(pull.repository)?.nameWithOwner)
    const requests: ReviewRequest[] = direct.has(url)
      ? [{ kind: 'you' }]
      : (githubTeams(pull).length ? githubTeams(pull) : ['a team']).map((team) => ({
          kind: 'team',
          team
        }))
    items.set(url, {
      key: `github:${host}/${repo}#${pull.number}`,
      forge: 'github',
      source: host,
      repo,
      number: pull.number,
      title: text(pull.title),
      author: text(record(pull.author)?.login),
      url,
      headSha: text(pull.headRefOid),
      draft: pull.isDraft === true,
      activityAt: isoTime(pull.updatedAt),
      requests,
      waiting: true,
      checks: githubChecks(pull)
    })
  }
  return [...items.values()]
}

export function azureConnectionUrl(origin: string): string {
  return `${origin}/_apis/connectionData`
}

export function azureTeamsUrl(origin: string): string {
  return `${origin}/_apis/teams?$mine=true&$top=200&api-version=7.1-preview.3`
}

export function azureReviewerPullsUrl(origin: string, reviewerId: string): string {
  return `${origin}/_apis/git/pullrequests?searchCriteria.reviewerId=${encodeURIComponent(reviewerId)}&searchCriteria.status=active&$top=100&api-version=7.1`
}

export function azureUserId(body: unknown): string | null {
  const id = text(record(record(body)?.authenticatedUser)?.id)
  return id || null
}

export function azureTeamsOf(body: unknown): AzureTeam[] {
  return list(record(body)?.value)
    .map((team) => ({ id: text(team.id), name: text(team.name) }))
    .filter((team) => team.id !== '')
}

function groupName(displayName: string): string {
  return displayName.replace(/^\[[^\]]*\]\\/, '')
}

function votedForGroup(reviewer: Json): boolean {
  return Array.isArray(reviewer.votedFor) && reviewer.votedFor.length > 0
}

export function azureReviewItems(
  origin: string,
  pulls: Json[],
  me: string,
  teams: AzureTeam[]
): ReviewItem[] {
  const items = new Map<string, ReviewItem>()
  for (const pull of pulls) {
    const number = pull.pullRequestId
    if (typeof number !== 'number' || pull.status !== 'active') continue
    if (sameId(record(pull.createdBy)?.id, me)) continue
    const repository = record(pull.repository)
    const project = text(record(repository?.project)?.name)
    const name = text(repository?.name)
    if (!project || !name) continue
    const key = `azure:${azureOrganization(origin)}/${project}/${name}#${number}`
    if (items.has(key)) continue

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

    const myVote = typeof mine?.vote === 'number' ? mine.vote : 0
    const waiting = myVote === 0 && (direct || teamEntries.some((entry) => (entry.vote ?? 0) === 0))

    items.set(key, {
      key,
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
      requests,
      waiting,
      checks: null
    })
  }
  return [...items.values()]
}

export function azureIterationsUrl(item: ReviewItem): string {
  const slash = item.repo.indexOf('/')
  const project = encodeURIComponent(item.repo.slice(0, slash))
  const name = encodeURIComponent(item.repo.slice(slash + 1))
  return `${item.source}/${project}/_apis/git/repositories/${name}/pullRequests/${item.number}/iterations?api-version=7.1`
}

export function azureLastPush(body: unknown): string {
  return latest(list(record(body)?.value).map((iteration) => isoTime(iteration.createdDate)))
}

export function withActivity(item: ReviewItem, at: string): ReviewItem {
  const activityAt = latest([item.activityAt, at])
  return activityAt === item.activityAt ? item : { ...item, activityAt }
}

import type {
  PullRequestCheck,
  PullRequestCheckState,
  PullRequestReview,
  PullRequestState,
  PullRequestSummary
} from './pullRequestTypes'

export interface GithubRepo {
  host: string
  owner: string
  name: string
}

export function githubRepoOf(url: URL): GithubRepo | null {
  const host = url.hostname.toLowerCase()
  if (!host.split('.').includes('github')) return null
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length !== 2) return null
  return { host, owner: segments[0], name: segments[1] }
}

const fields = `number title url state isDraft isCrossRepository mergeable reviewDecision createdAt
reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { isResolved } }
commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage } nodes {
__typename
... on CheckRun { name status conclusion }
... on StatusContext { context state }
} } } } } }`

const newest = 'orderBy: { field: CREATED_AT, direction: DESC }'

export function pullsQuery(count: number): string {
  const variables = Array.from(
    { length: count },
    (_, i) => `, $b${i}: String!, $r${i}: String!`
  ).join('')
  const aliases = Array.from(
    { length: count },
    (_, i) =>
      `b${i}: pullRequests(headRefName: $b${i}, first: 20, ${newest}) { nodes { ...pull } }
r${i}: ref(qualifiedName: $r${i}) { associatedPullRequests(first: 5, ${newest}) { nodes { ...pull } } }`
  ).join('\n')
  return `query($owner: String!, $name: String!${variables}) {
repository(owner: $owner, name: $name) {
${aliases}
}
}
fragment pull on PullRequest { ${fields} }`
}

export function pullsVariables(branches: string[]): [string, string][] {
  return branches.flatMap((branch, i): [string, string][] => [
    [`b${i}`, branch],
    [`r${i}`, `refs/heads/${branch}`]
  ])
}

type Json = Record<string, unknown>

function record(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

function nodes(value: unknown): Json[] {
  const list = record(value)?.nodes
  if (!Array.isArray(list)) return []
  return list.map(record).filter((item): item is Json => item !== null)
}

function hasMore(value: unknown): boolean {
  return record(record(value)?.pageInfo)?.hasNextPage === true
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function pullState(pull: Json): PullRequestState {
  if (pull.state === 'MERGED') return 'completed'
  if (pull.state === 'CLOSED') return 'abandoned'
  return pull.isDraft === true ? 'draft' : 'active'
}

export function reviewState(decision: unknown): PullRequestReview {
  if (decision === 'APPROVED') return 'approved'
  if (decision === 'CHANGES_REQUESTED') return 'waiting'
  return 'pending'
}

const passed = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
const pendingStatus = new Set(['PENDING', 'EXPECTED'])

export function contextCheck(context: Json): PullRequestCheck | null {
  if (context.__typename === 'CheckRun') {
    const name = text(context.name) || 'Check'
    if (context.status !== 'COMPLETED') return { name, state: 'pending' }
    const state: PullRequestCheckState = passed.has(text(context.conclusion)) ? 'passed' : 'failed'
    return { name, state }
  }
  if (context.__typename === 'StatusContext') {
    const name = text(context.context) || 'Status'
    const status = text(context.state)
    if (status === 'SUCCESS') return { name, state: 'passed' }
    if (pendingStatus.has(status)) return { name, state: 'pending' }
    return { name, state: 'failed' }
  }
  return null
}

function contextsOf(pull: Json): unknown {
  const commit = record(nodes(pull.commits)[0]?.commit)
  return record(commit?.statusCheckRollup)?.contexts
}

function checksOf(pull: Json): PullRequestCheck[] {
  return nodes(contextsOf(pull))
    .map(contextCheck)
    .filter((check): check is PullRequestCheck => check !== null)
}

export function pickPull(pulls: Json[]): Json | null {
  const valid = pulls.filter(
    (pull) => typeof pull.number === 'number' && pull.isCrossRepository !== true
  )
  return (
    valid.find((pull) => pull.state === 'OPEN') ??
    [...valid].sort((a, b) => text(b.createdAt).localeCompare(text(a.createdAt)))[0] ??
    null
  )
}

export function summarize(pull: Json): PullRequestSummary {
  const state = pullState(pull)
  const open = state === 'active' || state === 'draft'
  return {
    id: pull.number as number,
    title: text(pull.title),
    url: text(pull.url),
    state,
    conflicts: pull.mergeable === 'CONFLICTING',
    review: reviewState(pull.reviewDecision),
    checks: open ? checksOf(pull) : null,
    threads: open
      ? nodes(pull.reviewThreads).filter((thread) => thread.isResolved === false).length
      : null,
    ...(open && hasMore(pull.reviewThreads) ? { threadsMore: true } : {}),
    ...(open && hasMore(contextsOf(pull)) ? { checksMore: true } : {})
  }
}

export function githubFailure(body: Json | null): string {
  const errors = Array.isArray(body?.errors) ? body.errors.map(record) : []
  const messages = errors.map((error) => text(error?.message)).filter(Boolean)
  if (messages.length > 0) return messages.join('\n')
  return text(body?.message) || 'GitHub returned no repository'
}

export function githubPulls(
  body: unknown,
  branches: string[]
): Record<string, PullRequestSummary | null> {
  const root = record(body)
  const repository = record(record(root?.data)?.repository)
  if (!repository) throw new Error(githubFailure(root))
  const result: Record<string, PullRequestSummary | null> = Object.create(null)
  branches.forEach((branch, i) => {
    const own = nodes(record(repository[`r${i}`])?.associatedPullRequests)
    const pull = pickPull([...own, ...nodes(repository[`b${i}`])])
    result[branch] = pull && text(pull.url).startsWith('https://') ? summarize(pull) : null
  })
  return result
}

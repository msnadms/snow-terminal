import type {
  PullRequestCheck,
  PullRequestCheckState,
  PullRequestReview,
  PullRequestState,
  PullRequestSummary
} from './pullRequestTypes'

export interface AzureRepo {
  origin: string
  project: string
  repository: string
  web: string
}

const apiVersion = 'api-version=7.1'

export function azureRepoOf(url: URL): AzureRepo | null {
  const host = url.hostname.toLowerCase()
  const segments = url.pathname.split('/').filter(Boolean)
  const git = segments.indexOf('_git')
  if (git < 0 || git !== segments.length - 2) return null
  const repository = segments[git + 1]
  const before = segments.slice(0, git)

  let origin: string
  let rest: string[]
  if (host === 'dev.azure.com') {
    if (before.length < 1) return null
    origin = `https://dev.azure.com/${before[0]}`
    rest = before.slice(1)
  } else if (host.endsWith('.visualstudio.com')) {
    const collection = before[0]?.toLowerCase() === 'defaultcollection'
    origin = `https://${host}${collection ? `/${before[0]}` : ''}`
    rest = collection ? before.slice(1) : before
  } else {
    return null
  }
  if (rest.length > 1) return null
  const project = rest[0] ?? repository
  return { origin, project, repository, web: `${origin}/${project}/_git/${repository}` }
}

function repositoryApi(repo: AzureRepo): string {
  return `${repo.origin}/${repo.project}/_apis/git/repositories/${repo.repository}`
}

export function pullsUrl(repo: AzureRepo, branch: string, status: 'active' | 'all'): string {
  const source = encodeURIComponent(`refs/heads/${branch}`)
  return `${repositoryApi(repo)}/pullrequests?searchCriteria.sourceRefName=${source}&searchCriteria.status=${status}&$top=100&${apiVersion}`
}

export function threadsUrl(repo: AzureRepo, id: number): string {
  return `${repositoryApi(repo)}/pullRequests/${id}/threads?${apiVersion}`
}

export function evaluationsUrl(origin: string, projectId: string, id: number): string {
  const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${projectId}/${id}`)
  return `${origin}/${encodeURIComponent(projectId)}/_apis/policy/evaluations?artifactId=${artifact}&api-version=7.1-preview.1`
}

type Json = Record<string, unknown>

function record(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

export function listOf(body: unknown): Json[] {
  const value = record(body)?.value
  if (!Array.isArray(value)) return []
  return value.map(record).filter((item): item is Json => item !== null)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function pickPull(pulls: Json[]): Json | null {
  const valid = pulls.filter(
    (pull) => typeof pull.pullRequestId === 'number' && record(pull.forkSource) === null
  )
  const active = valid.find((pull) => pull.status === 'active')
  if (active) return active
  return (
    [...valid].sort((a, b) => text(b.creationDate).localeCompare(text(a.creationDate)))[0] ?? null
  )
}

export function pullState(pull: Json): PullRequestState {
  if (pull.status === 'completed') return 'completed'
  if (pull.status === 'abandoned') return 'abandoned'
  return pull.isDraft === true ? 'draft' : 'active'
}

export function reviewState(reviewers: unknown): PullRequestReview {
  const votes = (Array.isArray(reviewers) ? reviewers : [])
    .map(record)
    .filter((reviewer): reviewer is Json => reviewer !== null && typeof reviewer.vote === 'number')
  if (votes.some((reviewer) => (reviewer.vote as number) <= -10)) return 'rejected'
  if (votes.some((reviewer) => (reviewer.vote as number) < 0)) return 'waiting'
  const requiredPending = votes.some(
    (reviewer) => reviewer.isRequired === true && (reviewer.vote as number) < 5
  )
  if (!requiredPending && votes.some((reviewer) => (reviewer.vote as number) >= 5))
    return 'approved'
  return 'pending'
}

const checkStates: Record<string, PullRequestCheckState> = {
  approved: 'passed',
  queued: 'pending',
  running: 'pending',
  rejected: 'failed',
  broken: 'failed'
}

export function policyChecks(evaluations: Json[]): PullRequestCheck[] {
  const checks: PullRequestCheck[] = []
  for (const evaluation of evaluations) {
    const state = checkStates[text(evaluation.status)]
    const configuration = record(evaluation.configuration)
    if (!state || !configuration || configuration.isEnabled === false) continue
    const name =
      text(record(configuration.settings)?.displayName) ||
      text(record(configuration.type)?.displayName) ||
      'Policy'
    checks.push({ name, state })
  }
  return checks
}

const ciPolicyTypes = new Set([
  '0609b952-1397-4640-95ec-e00a01b2c241',
  'cbdc66da-9728-4af8-aada-9a5a32e4a226'
])

export function ciPolicy(evaluation: Json): boolean {
  const type = record(record(evaluation.configuration)?.type)
  return ciPolicyTypes.has(text(type?.id).toLowerCase())
}

export function checksRollup(checks: PullRequestCheck[]): PullRequestCheckState | null {
  if (checks.some((check) => check.state === 'failed')) return 'failed'
  if (checks.some((check) => check.state === 'pending')) return 'pending'
  return checks.length > 0 ? 'passed' : null
}

export function openThreads(threads: Json[]): number {
  return threads.filter((thread) => {
    if (thread.isDeleted === true) return false
    if (thread.status !== 'active' && thread.status !== 'pending') return false
    const comments = Array.isArray(thread.comments) ? thread.comments.map(record) : []
    return comments.some((comment) => comment?.commentType === 'text')
  }).length
}

export function projectIdOf(pull: Json): string | null {
  const id = text(record(record(pull.repository)?.project)?.id)
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

export function detailKey(pull: Json): string | null {
  const head = text(record(pull.lastMergeSourceCommit)?.commitId)
  if (typeof pull.pullRequestId !== 'number' || !head) return null
  const votes = (Array.isArray(pull.reviewers) ? pull.reviewers : [])
    .map(record)
    .filter((reviewer): reviewer is Json => reviewer !== null)
    .map((reviewer) => `${text(reviewer.id)}=${String(reviewer.vote)}`)
    .sort()
    .join(',')
  const merge = text(record(pull.lastMergeCommit)?.commitId)
  return [
    pull.pullRequestId,
    head,
    merge,
    text(pull.mergeStatus),
    pull.isDraft === true,
    votes
  ].join('|')
}

export function summarize(
  repo: AzureRepo,
  pull: Json,
  checks: PullRequestCheck[] | null,
  threads: number | null
): PullRequestSummary {
  const id = pull.pullRequestId as number
  return {
    id,
    title: text(pull.title),
    url: `${repo.web}/pullrequest/${id}`,
    state: pullState(pull),
    conflicts: pull.mergeStatus === 'conflicts',
    review: reviewState(pull.reviewers),
    checks,
    threads
  }
}

export function authorization(token: string): string {
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return `Bearer ${token}`
  return `Basic ${Buffer.from(`:${token}`).toString('base64')}`
}

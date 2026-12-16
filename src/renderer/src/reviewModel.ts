export type ReviewQueueResult = Awaited<ReturnType<typeof window.api.reviews.list>>
export type ReviewItem = ReviewQueueResult['items'][number]
export type ReviewSeenMap = Awaited<ReturnType<typeof window.api.reviews.seen>>

export type ReviewMark = 'new' | 'updated' | 'seen'
export type ReviewSectionKey = 'you' | 'teams'

export interface ReviewSection {
  key: ReviewSectionKey
  title: string
  items: ReviewItem[]
}

export function reviewMark(item: ReviewItem, seen: ReviewSeenMap): ReviewMark {
  if (!Object.hasOwn(seen, item.key)) return 'new'
  return item.headSha && seen[item.key].headSha !== item.headSha ? 'updated' : 'seen'
}

export function reviewTeams(item: ReviewItem): string {
  const names = item.requests.flatMap((request) => (request.kind === 'team' ? [request.team] : []))
  return [...new Set(names.filter(Boolean))].join(', ')
}

function sectionOf(item: ReviewItem): ReviewSectionKey {
  return item.requests.some((request) => request.kind === 'you') ? 'you' : 'teams'
}

const sectionTitles: Record<ReviewSectionKey, string> = {
  you: 'Waiting on you',
  teams: 'Waiting on your teams'
}

export type ReviewTab = 'requests' | 'mine'

export function byActivity(items: ReviewItem[]): ReviewItem[] {
  return [...items].sort(
    (a, b) => b.activityAt.localeCompare(a.activityAt) || a.key.localeCompare(b.key)
  )
}

export type ReviewVerdict = NonNullable<ReviewItem['verdict']>

export const verdictLabels: Record<ReviewVerdict, string> = {
  approved: 'approved',
  changes: 'changes requested',
  waiting: 'awaiting review'
}

export function reviewSections(items: ReviewItem[]): ReviewSection[] {
  const sorted = byActivity(items)
  return (['you', 'teams'] as const).map((key) => ({
    key,
    title: sectionTitles[key],
    items: sorted.filter((item) => sectionOf(item) === key)
  }))
}

export function visibleReviews(
  sections: ReviewSection[],
  collapsed: ReadonlySet<ReviewSectionKey>
): ReviewItem[] {
  return sections.flatMap((section) => (collapsed.has(section.key) ? [] : section.items))
}

export interface PullRequestRef {
  repo: string
  number: number
}

function pathSegments(url: string): string[] | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  return parsed.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment).toLowerCase()
      } catch {
        return segment.toLowerCase()
      }
    })
}

function repoBefore(segments: string[], at: number): string | null {
  const from = segments[at - 2] === '_git' ? at - 3 : at - 2
  return from < 0 ? null : segments.slice(from, at).join('/')
}

export function pullRequestRef(url: string): PullRequestRef | null {
  const segments = pathSegments(url)
  if (!segments) return null
  const at = segments.findIndex(
    (segment, i) =>
      (segment === 'pull' || segment === 'pullrequest') && /^\d+$/.test(segments[i + 1] ?? '')
  )
  if (at === -1) return null
  const repo = repoBefore(segments, at)
  return repo ? { repo, number: Number(segments[at + 1]) } : null
}

function repoName(repo: string): string {
  return repo.slice(repo.lastIndexOf('/') + 1)
}

export function createdPullRequest(url: string, createUrl: string): PullRequestRef | null {
  const segments = pathSegments(createUrl)
  if (!segments) return null
  const at = segments.findIndex(
    (segment) => segment === 'compare' || segment === 'pullrequestcreate'
  )
  const repo = at === -1 ? null : repoBefore(segments, at)
  const ref = pullRequestRef(url)
  return repo && ref && repoName(ref.repo) === repoName(repo) ? ref : null
}

export function sameRef(a: PullRequestRef | null, b: PullRequestRef | null): boolean {
  return a !== null && b !== null && a.number === b.number && repoName(a.repo) === repoName(b.repo)
}

export function findPullRequest<T extends { url: string }>(
  items: T[],
  ref: PullRequestRef
): T | undefined {
  const refs = items.map((item) => ({ item, ref: pullRequestRef(item.url) }))
  const exact = refs.find(
    (entry) => entry.ref?.repo === ref.repo && entry.ref.number === ref.number
  )
  return (exact ?? refs.find((entry) => sameRef(entry.ref, ref)))?.item
}

export function stepReview(
  items: ReviewItem[],
  current: string | null,
  delta: number
): ReviewItem | null {
  if (items.length === 0) return null
  const index = items.findIndex((item) => item.key === current)
  if (index === -1) return delta > 0 ? items[0] : items[items.length - 1]
  return items[Math.max(0, Math.min(items.length - 1, index + delta))]
}

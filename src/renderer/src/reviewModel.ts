export type ReviewQueueResult = Awaited<ReturnType<typeof window.api.reviews.list>>
export type ReviewItem = ReviewQueueResult['items'][number]
export type ReviewSeenMap = Awaited<ReturnType<typeof window.api.reviews.seen>>

export type ReviewMark = 'new' | 'updated' | 'seen'
export type ReviewSectionKey = 'you' | 'teams' | 'reviewed'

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
  if (!item.waiting) return 'reviewed'
  return item.requests.some((request) => request.kind === 'you') ? 'you' : 'teams'
}

const sectionTitles: Record<ReviewSectionKey, string> = {
  you: 'Requested from you',
  teams: 'Requested from your teams',
  reviewed: 'Already reviewed'
}

export function reviewSections(items: ReviewItem[]): ReviewSection[] {
  const sorted = [...items].sort(
    (a, b) => b.activityAt.localeCompare(a.activityAt) || a.key.localeCompare(b.key)
  )
  return (['you', 'teams', 'reviewed'] as const).map((key) => ({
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

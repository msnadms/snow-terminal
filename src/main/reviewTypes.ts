export type ReviewForge = 'github' | 'azure'
export type ReviewChecks = 'passed' | 'pending' | 'failed'

export type ReviewReload = 'cached' | 'recheck' | 'refresh'

export type ReviewVerdict = 'approved' | 'changes' | 'waiting'

export type ReviewRequest = { kind: 'you' } | { kind: 'team'; team: string }

export interface ReviewItem {
  key: string
  forge: ReviewForge
  source: string
  repo: string
  number: number
  title: string
  author: string
  url: string
  headSha: string
  draft: boolean
  activityAt: string
  requests: ReviewRequest[]
  checks: ReviewChecks | null
  verdict?: ReviewVerdict | null
}

export interface ReviewSourceError {
  source: string
  error: string
  detail?: string
}

export interface ReviewQueueResult {
  items: ReviewItem[]
  mine: ReviewItem[]
  errors: ReviewSourceError[]
  at: number
}

export interface ReviewSeen {
  headSha: string
  at: number
}

export type ReviewSeenMap = Record<string, ReviewSeen>

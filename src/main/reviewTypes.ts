export type ReviewForge = 'github' | 'azure'
export type ReviewChecks = 'passed' | 'pending' | 'failed'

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
  waiting: boolean
  checks: ReviewChecks | null
}

export interface ReviewSourceError {
  source: string
  error: string
  detail?: string
}

export interface ReviewQueueResult {
  items: ReviewItem[]
  errors: ReviewSourceError[]
  at: number
}

export interface ReviewSeen {
  headSha: string
  at: number
}

export type ReviewSeenMap = Record<string, ReviewSeen>

export type PullRequestState = 'active' | 'draft' | 'completed' | 'abandoned'
export type PullRequestReview = 'approved' | 'waiting' | 'rejected' | 'pending'
export type PullRequestCheckState = 'passed' | 'pending' | 'failed'

export interface PullRequestCheck {
  name: string
  state: PullRequestCheckState
}

export interface PullRequestSummary {
  id: number
  title: string
  url: string
  state: PullRequestState
  conflicts: boolean
  review: PullRequestReview
  checks: PullRequestCheck[] | null
  threads: number | null
  threadsMore?: boolean
  checksMore?: boolean
}

export interface PullRequestStatus {
  supported: boolean
  forge?: 'github' | 'azure'
  error?: string
  detail?: string
  pulls: Record<string, PullRequestSummary | null>
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  createdPullRequest,
  findPullRequest,
  pullRequestRef,
  sameRef,
  type PullRequestRef,
  type ReviewItem
} from '@renderer/reviewModel'

export interface PullRequestHandoff {
  seq: number
  cwd: string
  branch: string
  url: string
  forge: 'github' | 'azure'
}

export type PendingPullRequest =
  | { phase: 'checking' | 'creating'; handoff: PullRequestHandoff }
  | {
      phase: 'opened' | 'unlisted'
      handoff: PullRequestHandoff
      ref: PullRequestRef
      url: string
      title: string | null
    }

const retryMs = [3_000, 10_000, 30_000, 60_000]
const giveUpMs = 90_000

interface HandoffOptions {
  active: boolean
  handoff: PullRequestHandoff | null
  mine: ReviewItem[]
  show: (url: string) => void
  select: (key: string) => void
  refresh: () => void
}

export interface HandoffState {
  pending: PendingPullRequest | null
  onUrl: (url: string) => void
  dismiss: () => void
}

function openPull(
  handoff: PullRequestHandoff,
  status: Awaited<ReturnType<typeof window.api.pullRequests.status>> | null
): { url: string; title: string } | null {
  if (!status || !Object.hasOwn(status.pulls, handoff.branch)) return null
  const pull = status.pulls[handoff.branch]
  return pull && (pull.state === 'active' || pull.state === 'draft') ? pull : null
}

function lookUp(handoff: PullRequestHandoff): Promise<{ url: string; title: string } | null> {
  return window.api.pullRequests
    .status(handoff.cwd, [handoff.branch], true)
    .catch(() => null)
    .then((status) => openPull(handoff, status))
}

export function usePullRequestHandoff({
  active,
  handoff,
  mine,
  show,
  select,
  refresh
}: HandoffOptions): HandoffState {
  const [resolved, setResolved] = useState<PendingPullRequest | null>(null)
  const [dismissed, setDismissed] = useState<PullRequestHandoff | null>(null)

  const pending: PendingPullRequest | null =
    !handoff || dismissed === handoff
      ? null
      : resolved?.handoff === handoff
        ? resolved
        : { phase: 'checking', handoff }

  const match =
    pending?.phase === 'opened' || pending?.phase === 'unlisted'
      ? findPullRequest(mine, pending.ref)
      : undefined
  if (match && handoff) {
    setDismissed(handoff)
    select(match.key)
  }

  const current = useRef(pending)
  const leftPrevious = useRef<PullRequestHandoff | null>(null)
  const latest = useRef({ show, refresh })
  useLayoutEffect(() => {
    current.current = pending
    latest.current = { show, refresh }
  })

  useEffect(() => {
    if (!handoff) return
    void lookUp(handoff).then((pull) => {
      const now = current.current
      if (now?.handoff !== handoff || now.phase !== 'checking') return
      const ref = pull && pullRequestRef(pull.url)
      if (pull && ref) {
        setResolved({ phase: 'opened', handoff, ref, url: pull.url, title: pull.title })
        latest.current.show(pull.url)
      } else {
        const creating: PendingPullRequest = { phase: 'creating', handoff }
        current.current = creating
        setResolved(creating)
        latest.current.show(handoff.url)
      }
    })
  }, [handoff])

  const onUrl = useCallback((url: string): void => {
    const now = current.current
    if (now?.phase !== 'creating') return
    if (!pullRequestRef(url)) {
      leftPrevious.current = now.handoff
      return
    }
    if (leftPrevious.current !== now.handoff) return
    const ref = createdPullRequest(url, now.handoff.url)
    if (!ref) return
    const opened: PendingPullRequest = {
      phase: 'opened',
      handoff: now.handoff,
      ref,
      url,
      title: null
    }
    current.current = opened
    setResolved(opened)
    void lookUp(now.handoff).then((pull) => {
      const now = current.current
      if (now?.handoff !== opened.handoff || !('ref' in now) || !pull) return
      if (!sameRef(pullRequestRef(pull.url), ref)) return
      setResolved({ ...now, url: pull.url, title: pull.title })
    })
  }, [])

  const waiting = pending?.phase === 'opened' ? pending.handoff : null
  useEffect(() => {
    if (!waiting || !active) return
    const timers = retryMs.map((ms) => setTimeout(() => latest.current.refresh(), ms))
    timers.push(
      setTimeout(() => {
        const now = current.current
        if (now?.handoff === waiting && now.phase === 'opened')
          setResolved({ ...now, phase: 'unlisted' })
      }, giveUpMs)
    )
    return () => timers.forEach(clearTimeout)
  }, [waiting, active])

  const dismiss = useCallback(() => setDismissed(handoff), [handoff])

  return { pending: match ? null : pending, onUrl, dismiss }
}

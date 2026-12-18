import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewQueueResult, ReviewSeenMap } from '@renderer/reviewModel'

const pollMs = 60_000

type ReviewReload = NonNullable<Parameters<typeof window.api.reviews.list>[0]>

const reloadRank: Record<ReviewReload, number> = { cached: 0, recheck: 1, refresh: 2 }

export interface ReviewQueueState {
  result: ReviewQueueResult | null
  loading: boolean
  seen: ReviewSeenMap
  refresh: () => void
  recheck: () => void
  markSeen: (key: string, headSha: string) => void
}

export function useReviewQueue(active: boolean): ReviewQueueState {
  const [result, setResult] = useState<ReviewQueueResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [seen, setSeen] = useState<ReviewSeenMap>({})
  const loadRef = useRef<(reload: ReviewReload) => void>(() => undefined)

  useEffect(() => {
    let stopped = false
    window.api.reviews
      .seen()
      .then((value) => {
        if (!stopped) setSeen(value)
      })
      .catch(() => undefined)
    const off = window.api.reviews.onSeenChanged(setSeen)
    return () => {
      stopped = true
      off()
    }
  }, [])

  useEffect(() => {
    if (!active) return
    let stopped = false
    let running = false
    let next: ReviewReload = 'cached'
    const load = async (reload: ReviewReload): Promise<void> => {
      if (running) {
        if (reloadRank[reload] > reloadRank[next]) next = reload
        return
      }
      running = true
      setLoading(true)
      try {
        const answer = await window.api.reviews.list(reload).catch(() => null)
        if (!stopped && answer) setResult(answer)
      } finally {
        running = false
        if (!stopped) setLoading(false)
      }
      const queued = next
      next = 'cached'
      if (queued !== 'cached' && !stopped) void load(queued)
    }
    loadRef.current = (reload) => void load(reload)
    void load('cached')
    const timer = setInterval(() => void load('cached'), pollMs)
    const onFocus = (): void => void load('cached')
    window.addEventListener('focus', onFocus)
    return () => {
      stopped = true
      loadRef.current = () => undefined
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [active])

  const refresh = useCallback(() => loadRef.current('refresh'), [])
  const recheck = useCallback(() => loadRef.current('recheck'), [])

  const markSeen = useCallback((key: string, headSha: string) => {
    setSeen((prev) =>
      Object.hasOwn(prev, key) && prev[key].headSha === headSha
        ? prev
        : { ...prev, [key]: { headSha, at: Date.now() } }
    )
    void window.api.reviews.markSeen(key, headSha).catch(() => undefined)
  }, [])

  return { result, loading, seen, refresh, recheck, markSeen }
}

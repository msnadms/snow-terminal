import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewQueueResult, ReviewSeenMap } from '@renderer/reviewModel'

const pollMs = 60_000

export interface ReviewQueueState {
  result: ReviewQueueResult | null
  loading: boolean
  seen: ReviewSeenMap
  refresh: () => void
  markSeen: (key: string, headSha: string) => void
}

export function useReviewQueue(active: boolean): ReviewQueueState {
  const [result, setResult] = useState<ReviewQueueResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [seen, setSeen] = useState<ReviewSeenMap>({})
  const loadRef = useRef<(force: boolean) => void>(() => undefined)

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
    let forceNext = false
    const load = async (force: boolean): Promise<void> => {
      if (running) {
        forceNext ||= force
        return
      }
      running = true
      setLoading(true)
      try {
        const next = await window.api.reviews.list(force).catch(() => null)
        if (!stopped && next) setResult(next)
      } finally {
        running = false
        if (!stopped) setLoading(false)
      }
      if (forceNext && !stopped) {
        forceNext = false
        void load(true)
      }
    }
    loadRef.current = (force) => void load(force)
    void load(false)
    const timer = setInterval(() => void load(false), pollMs)
    const onFocus = (): void => void load(false)
    window.addEventListener('focus', onFocus)
    return () => {
      stopped = true
      loadRef.current = () => undefined
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [active])

  const refresh = useCallback(() => loadRef.current(true), [])

  const markSeen = useCallback((key: string, headSha: string) => {
    setSeen((prev) =>
      Object.hasOwn(prev, key) && prev[key].headSha === headSha
        ? prev
        : { ...prev, [key]: { headSha, at: Date.now() } }
    )
    void window.api.reviews.markSeen(key, headSha).catch(() => undefined)
  }, [])

  return { result, loading, seen, refresh, markSeen }
}

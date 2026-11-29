import { useEffect, useMemo, useRef, useState } from 'react'
import { uniqueBy } from './format'
import type { ProjectShape } from './projectIcons'
import type { Preset } from './useSnowconfig'

const shapeTtlMs = 60_000

interface Asked {
  at: number
  epoch: number
  token: object
}

export function useProjectShapes(presets: Preset[], active: boolean): Record<string, ProjectShape> {
  const [shapes, setShapes] = useState<Record<string, ProjectShape>>({})
  const [epoch, setEpoch] = useState(0)
  const asked = useRef(new Map<string, Asked>())
  const cwdKey = useMemo(
    () =>
      uniqueBy(
        presets.map((preset) => preset.cwd),
        (cwd) => cwd
      ).join('\n'),
    [presets]
  )

  useEffect(() => window.api.git.onReposChanged(() => setEpoch((value) => value + 1)), [])

  useEffect(() => {
    if (!cwdKey) return
    const now = Date.now()
    const stale = cwdKey.split('\n').filter((cwd) => {
      const last = asked.current.get(cwd)
      return !last || last.epoch !== epoch || (active && now - last.at > shapeTtlMs)
    })
    if (stale.length === 0) return
    const token = {}
    for (const cwd of stale) asked.current.set(cwd, { at: now, epoch, token })
    Promise.all(
      stale.map(async (cwd) => {
        try {
          return [[cwd, await window.api.project.describe(cwd)] as const]
        } catch {
          return []
        }
      })
    ).then((resolved) => {
      const current = resolved.flat().filter(([cwd]) => asked.current.get(cwd)?.token === token)
      if (current.length === 0) return
      setShapes((previous) => ({ ...previous, ...Object.fromEntries(current) }))
    })
  }, [cwdKey, active, epoch])

  return shapes
}

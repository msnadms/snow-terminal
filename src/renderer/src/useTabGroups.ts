import { useEffect, useMemo, useRef, useState } from 'react'
import type { Tab } from './appModel'
import { uniqueBy } from './format'

export type TabGroup = { key: string; repo: string }

export function useTabGroups(
  tabs: Tab[],
  tabCwd: (tab: Tab) => string | undefined
): Record<number, TabGroup | null> {
  const [roots, setRoots] = useState<Record<string, TabGroup | null>>({})
  const [rootsEpoch, setRootsEpoch] = useState(0)
  const rootsRef = useRef(roots)
  useEffect(() => {
    rootsRef.current = roots
  }, [roots])
  const rootsKey = useMemo(
    () =>
      uniqueBy(
        tabs.map(tabCwd).filter((dir): dir is string => dir != null),
        (dir) => dir
      ).join('\n'),
    [tabs, tabCwd]
  )

  useEffect(
    () =>
      window.api.git.onReposChanged(() => {
        setRoots({})
        setRootsEpoch((epoch) => epoch + 1)
      }),
    []
  )

  useEffect(() => {
    let cancelled = false
    const dirs = (rootsKey ? rootsKey.split('\n') : []).filter((dir) => !(dir in rootsRef.current))
    if (dirs.length === 0) return
    Promise.all(
      dirs.map(async (dir) => {
        try {
          const owner = await window.api.git.workspace(dir)
          return [[dir, owner ? { key: owner.path, repo: owner.common } : null] as const]
        } catch {
          return []
        }
      })
    ).then((resolved) => {
      if (!cancelled) setRoots((prev) => ({ ...prev, ...Object.fromEntries(resolved.flat()) }))
    })
    return () => {
      cancelled = true
    }
  }, [rootsKey, rootsEpoch])

  return useMemo(() => {
    const result: Record<number, TabGroup | null> = {}
    for (const tab of tabs) {
      const dir = tabCwd(tab)
      const root = dir ? roots[dir] : null
      const presetName = tab.kind === 'shell' ? tab.presetName : undefined
      const preset = presetName ? `preset:${presetName}` : null
      result[tab.id] = root ?? (preset ? { key: preset, repo: preset } : null)
    }
    return result
  }, [tabs, tabCwd, roots])
}

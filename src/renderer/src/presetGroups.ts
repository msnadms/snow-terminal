import { basename, normalizePath } from './format'
import type { ProjectShape } from './projectIcons'
import type { Preset } from './useSnowconfig'

export interface PresetEntry {
  preset: Preset
  index: number
  shape: ProjectShape | undefined
}

export type PresetGroup =
  | { kind: 'repo'; key: string; root: string; name: string; entries: PresetEntry[] }
  | { kind: 'multi'; key: 'multi'; entries: PresetEntry[] }
  | { kind: 'other'; key: 'other'; entries: PresetEntry[] }

function rootKey(root: string, windows: boolean): string {
  const normalized = normalizePath(root)
  return windows ? normalized.toLowerCase() : normalized
}

export function groupPresets(
  presets: Preset[],
  shapes: Record<string, ProjectShape>,
  windows = navigator.platform.startsWith('Win')
): PresetGroup[] {
  const repos = new Map<string, Extract<PresetGroup, { kind: 'repo' }>>()
  const multi: PresetEntry[] = []
  const other: PresetEntry[] = []

  presets.forEach((preset, index) => {
    if (preset.hidden) return
    const shape = shapes[preset.cwd]
    const entry = { preset, index, shape }
    const root = shape?.repo?.common
    if (root) {
      const key = rootKey(root, windows)
      const group = repos.get(key)
      if (group) group.entries.push(entry)
      else repos.set(key, { kind: 'repo', key, root, name: basename(root), entries: [entry] })
    } else if (shape && shape.children.length > 0) multi.push(entry)
    else other.push(entry)
  })

  return [
    ...(multi.length > 0
      ? [{ kind: 'multi' as const, key: 'multi' as const, entries: multi }]
      : []),
    ...repos.values(),
    ...(other.length > 0 ? [{ kind: 'other' as const, key: 'other' as const, entries: other }] : [])
  ]
}

export function groupedPresets(groups: PresetGroup[]): Preset[] {
  return groups.flatMap((group) => group.entries.map((entry) => entry.preset))
}

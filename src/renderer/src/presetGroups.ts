import { basename, normalizePath } from './format'
import { presetIcons, type ChildIcon, type IconPart, type ProjectShape } from './projectIcons'
import type { Preset } from './useSnowconfig'

export interface PresetEntry {
  preset: Preset
  index: number
  shape: ProjectShape | undefined
  icons: ChildIcon[]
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

  const byName = new Map<string, Preset>()
  for (const preset of presets) if (!byName.has(preset.name)) byName.set(preset.name, preset)
  const partOf = (preset: Preset | undefined, primary = false): IconPart[] => {
    const shape = preset && shapes[preset.cwd]
    return shape ? [{ name: preset.name, shape, primary }] : []
  }

  presets.forEach((preset, index) => {
    if (preset.hidden) return
    const shape = shapes[preset.cwd]
    const icons = presetIcons([
      ...partOf(preset, true),
      ...(preset.splits ?? []).flatMap((name) => partOf(byName.get(name)))
    ])
    const entry = { preset, index, shape, icons }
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

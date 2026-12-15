import { useMemo } from 'react'
import { distance, toHex, toLab, type Lab } from '@renderer/color'
import { normalizePath } from '@renderer/format'
import { useTheme, type Theme } from '@renderer/themeStore'
import { fallbackLanes } from '@renderer/useGitColors'

const neutralChroma = 0.03
const lightnessStep = 0.08
const lightnessRange = [0.38, 0.92]

function distinctColors(colors: string[]): string[] {
  const keys = colors.map((color) => color.trim().toLowerCase())
  return colors.filter((_, i) => toLab(keys[i]) && keys.indexOf(keys[i]) === i)
}

function chromatic(color: string): boolean {
  const lab = toLab(color)
  return !!lab && Math.hypot(lab[1], lab[2]) > neutralChroma
}

export function themeGroupPalette(theme: Pick<Theme, 'git' | 'syntax'>): string[] {
  if (theme.git.groups?.length) return distinctColors(theme.git.groups)
  return distinctColors([...theme.git.lanes, ...Object.values(theme.syntax)]).filter(chromatic)
}

export function useGroupPalette(): string[] | undefined {
  const theme = useTheme()
  return useMemo(() => (theme ? themeGroupPalette(theme) : undefined), [theme])
}

function hash(key: string): number {
  let value = 2166136261
  for (let i = 0; i < key.length; i++) {
    value ^= key.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

function repoKey(path: string): string {
  return normalizePath(path).toLowerCase()
}

function variants(hex: string): string[] {
  const color = toLab(hex)
  if (!color) return []
  const [lightness, a, b] = color
  const [floor, ceiling] = lightnessRange
  const steps = Math.ceil((ceiling - floor) / lightnessStep)
  return Array.from({ length: steps }, (_, i) => (i + 1) * lightnessStep)
    .flatMap((shift) => [shift, -shift])
    .map((shift) => toHex([Math.min(ceiling, Math.max(floor, lightness + shift)), a, b]))
}

function separation(candidate: string, taken: Lab[]): number {
  const color = toLab(candidate)
  if (!color) return 0
  if (taken.length === 0) return Infinity
  return Math.min(...taken.map((other) => distance(color, other)))
}

type Assignments = {
  palette: string
  colors: Map<string, string>
  used: Set<string>
  taken: Lab[]
}

let assigned: Assignments | null = null

function furthest(candidates: string[], taken: Lab[]): { color: string; score: number } | null {
  return candidates.reduce<{ color: string; score: number } | null>((best, candidate) => {
    const score = separation(candidate, taken)
    return best && best.score >= score ? best : { color: candidate, score }
  }, null)
}

function claim(palette: string[], preferred: number, taken: Lab[]): string {
  const order = palette.map((_, offset) => palette[(preferred + offset) % palette.length])
  const unused = (color: string): boolean => !assigned?.used.has(color)
  const free = order.filter(unused)
  const shifted = free.length > 0 ? [] : order.flatMap(variants)
  const fresh = shifted.filter(unused)
  const candidates = free.length > 0 ? free : fresh.length > 0 ? fresh : shifted
  return furthest(candidates, taken)?.color ?? palette[preferred]
}

export function repoColor(path: string, lanes?: string[]): string {
  const palette = lanes?.length ? lanes : fallbackLanes
  const paletteKey = palette.join(' ')
  if (assigned?.palette !== paletteKey)
    assigned = { palette: paletteKey, colors: new Map(), used: new Set(), taken: [] }

  const key = repoKey(path)
  const held = assigned.colors.get(key)
  if (held) return held

  const color = claim(palette, hash(key) % palette.length, assigned.taken)
  const point = toLab(color)
  assigned.colors.set(key, color)
  assigned.used.add(color)
  if (point) assigned.taken.push(point)
  return color
}

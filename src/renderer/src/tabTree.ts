import type { Tab } from './appModel'

export type TabFamily = { tab: Tab; children: Tab[] }

export type TabSegment = { group: string | null; families: TabFamily[] }

export type SortList =
  { kind: 'top' } | { kind: 'group'; group: string } | { kind: 'family'; parent: number }

export function ownerFor(tab: Tab | undefined): number | undefined {
  if (!tab) return undefined
  return tab.kind === 'shell' ? tab.id : tab.owner
}

export function regroupTabs<T>(items: T[], groupOf: (item: T) => string | null): T[] {
  const ordered: T[] = []
  const tail = new Map<string, number>()
  for (const item of items) {
    const group = groupOf(item)
    const at = group != null ? tail.get(group) : undefined
    if (group == null || at == null) {
      ordered.push(item)
      if (group != null) tail.set(group, ordered.length - 1)
      continue
    }
    ordered.splice(at + 1, 0, item)
    for (const [key, index] of tail) if (index > at) tail.set(key, index + 1)
    tail.set(group, at + 1)
  }
  return ordered
}

export function tabTree(tabs: Tab[], groupOf: (id: number) => string | null): TabSegment[] {
  const shells = new Set(tabs.filter((tab) => tab.kind === 'shell').map((tab) => tab.id))
  const children = new Map<number, Tab[]>()
  const roots: Tab[] = []
  for (const tab of tabs) {
    const owner = tab.kind === 'shell' ? undefined : tab.owner
    if (owner == null || !shells.has(owner)) {
      roots.push(tab)
      continue
    }
    const siblings = children.get(owner)
    if (siblings) siblings.push(tab)
    else children.set(owner, [tab])
  }
  const segments: TabSegment[] = []
  for (const tab of regroupTabs(roots, (root) => groupOf(root.id))) {
    const group = groupOf(tab.id)
    const family = { tab, children: children.get(tab.id) ?? [] }
    const last = segments[segments.length - 1]
    if (group != null && last?.group === group) last.families.push(family)
    else segments.push({ group, families: [family] })
  }
  return segments
}

export function flattenTree(tree: TabSegment[]): Tab[] {
  return tree.flatMap((segment) =>
    segment.families.flatMap((family) => [family.tab, ...family.children])
  )
}

export function arrayMove<T>(
  items: T[],
  from: number,
  to: number,
  count = items.length
): T[] | null {
  if (items.length !== count) return null
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return null
  const next = [...items]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

export function sortTree(
  tree: TabSegment[],
  list: SortList,
  from: number,
  to: number,
  count: number
): Tab[] | null {
  if (list.kind === 'top') {
    const moved = arrayMove(tree, from, to, count)
    return moved && flattenTree(moved)
  }
  if (list.kind === 'group') {
    const index = tree.findIndex((segment) => segment.group === list.group)
    if (index === -1) return null
    const families = arrayMove(tree[index].families, from, to, count)
    if (!families) return null
    return flattenTree(tree.map((segment, i) => (i === index ? { ...segment, families } : segment)))
  }
  let changed = false
  const next = tree.map((segment) => ({
    ...segment,
    families: segment.families.map((family) => {
      if (family.tab.id !== list.parent) return family
      const children = arrayMove(family.children, from, to, count)
      if (!children) return family
      changed = true
      return { ...family, children }
    })
  }))
  return changed ? flattenTree(next) : null
}

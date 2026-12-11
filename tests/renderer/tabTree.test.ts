import { describe, expect, it } from 'vitest'
import type { Tab } from '@renderer/appModel'
import { arrayMove, flattenTree, ownerFor, regroupTabs, sortTree, tabTree } from '@renderer/tabTree'

const shell = (id: number): Tab => ({ kind: 'shell', id, bottomTerminalId: id * 100 })
const browser = (id: number, owner?: number): Tab => ({ kind: 'browser', id, owner, url: 'x' })

const groupOf =
  (groups: Record<number, string>) =>
  (id: number): string | null =>
    groups[id] ?? null

const ids = (tabs: Tab[] | null): number[] | null => tabs && tabs.map((tab) => tab.id)

describe('regroupTabs', () => {
  const groupOfItem = (item: string): string | null =>
    item.includes(':') ? item.split(':')[0] : null

  it('pulls each group together at its first position', () => {
    expect(regroupTabs(['a:1', 'x', 'b:1', 'a:2', 'y', 'b:2'], groupOfItem)).toEqual([
      'a:1',
      'a:2',
      'x',
      'b:1',
      'b:2',
      'y'
    ])
  })

  it('leaves an already grouped order untouched', () => {
    const items = ['x', 'a:1', 'a:2', 'y']
    expect(regroupTabs(items, groupOfItem)).toEqual(items)
  })
})

describe('tabTree', () => {
  it('hangs owned tabs under their session and groups roots by workspace', () => {
    const tabs = [shell(1), browser(2, 1), shell(3), shell(4), browser(5, 3), browser(6)]
    const tree = tabTree(tabs, groupOf({ 1: 'w', 4: 'w', 3: 'v' }))
    expect(
      tree.map((segment) => ({
        group: segment.group,
        families: segment.families.map((f) => [f.tab.id, ...f.children.map((c) => c.id)])
      }))
    ).toEqual([
      { group: 'w', families: [[1, 2], [4]] },
      { group: 'v', families: [[3, 5]] },
      { group: null, families: [[6]] }
    ])
  })

  it('treats a tab whose owner is gone as a root', () => {
    const tree = tabTree([shell(1), browser(2, 9)], groupOf({}))
    expect(tree.map((segment) => segment.families[0].tab.id)).toEqual([1, 2])
  })

  it('flattens each family as parent then children', () => {
    const tabs = [shell(1), shell(3), browser(2, 1)]
    expect(ids(flattenTree(tabTree(tabs, groupOf({}))))).toEqual([1, 2, 3])
  })
})

describe('sortTree', () => {
  const tabs = [shell(1), browser(2, 1), browser(3, 1), shell(4), shell(5), shell(6)]
  const tree = tabTree(tabs, groupOf({ 4: 'w', 5: 'w' }))

  it('moves a top-level segment with its families', () => {
    expect(ids(sortTree(tree, { kind: 'top' }, 0, 2, 3))).toEqual([4, 5, 6, 1, 2, 3])
  })

  it('moves a family within its group', () => {
    expect(ids(sortTree(tree, { kind: 'group', group: 'w' }, 1, 0, 2))).toEqual([1, 2, 3, 5, 4, 6])
  })

  it('moves a child within its family', () => {
    expect(ids(sortTree(tree, { kind: 'family', parent: 1 }, 0, 1, 2))).toEqual([1, 3, 2, 4, 5, 6])
  })

  it('answers null for a no-op or an unknown list', () => {
    expect(sortTree(tree, { kind: 'top' }, 1, 1, 3)).toBeNull()
    expect(sortTree(tree, { kind: 'group', group: 'nope' }, 0, 1, 2)).toBeNull()
    expect(sortTree(tree, { kind: 'family', parent: 4 }, 0, 1, 0)).toBeNull()
  })

  it('refuses a drop measured against a list of a different length', () => {
    expect(sortTree(tree, { kind: 'top' }, 0, 2, 4)).toBeNull()
    expect(sortTree(tree, { kind: 'group', group: 'w' }, 1, 0, 3)).toBeNull()
    expect(sortTree(tree, { kind: 'family', parent: 1 }, 0, 1, 3)).toBeNull()
  })
})

describe('arrayMove', () => {
  it('moves to a final index', () => {
    expect(arrayMove(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(arrayMove(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(arrayMove(['a'], 0, 3)).toBeNull()
  })
})

describe('ownerFor', () => {
  it('is the session itself or the tab it hangs under', () => {
    expect(ownerFor(shell(1))).toBe(1)
    expect(ownerFor(browser(2, 1))).toBe(1)
    expect(ownerFor(browser(2))).toBeUndefined()
    expect(ownerFor(undefined)).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { extendSelection, headOf, selectionRange, type RangeCommit } from '@renderer/gitRange'

function graph(spec: [string, string[]][]): RangeCommit[] {
  return spec.map(([hash, parents], row) => ({ hash, row, parents }))
}

const linear = graph([
  ['e', ['d']],
  ['d', ['c']],
  ['c', ['b']],
  ['b', ['a']],
  ['a', []]
])

const merged = graph([
  ['m', ['c', 'x']],
  ['x', ['b']],
  ['c', ['b']],
  ['b', ['a']],
  ['a', []]
])

describe('selectionRange', () => {
  it('spans from the older pick to the newer regardless of click order', () => {
    for (const [anchor, end] of [
      ['d', 'b'],
      ['b', 'd']
    ]) {
      const range = selectionRange(linear, { kind: 'pick', anchor, end })
      expect(range?.base).toBe('a')
      expect(range?.head).toBe('d')
      expect([...(range?.included ?? [])].sort()).toEqual(['b', 'c', 'd'])
      expect(range?.linear).toBe(true)
    }
  })

  it('selects a single commit against its first parent', () => {
    const range = selectionRange(linear, { kind: 'pick', anchor: 'c', end: 'c' })
    expect(range?.base).toBe('b')
    expect([...(range?.included ?? [])]).toEqual(['c'])
  })

  it('uses no base for a range ending at the root commit', () => {
    const range = selectionRange(linear, { kind: 'pick', anchor: 'a', end: 'b' })
    expect(range?.base).toBeNull()
    expect([...(range?.included ?? [])].sort()).toEqual(['a', 'b'])
  })

  it('includes commits merged in from the side', () => {
    const range = selectionRange(merged, { kind: 'pick', anchor: 'c', end: 'm' })
    expect(range?.base).toBe('b')
    expect([...(range?.included ?? [])].sort()).toEqual(['c', 'm', 'x'])
  })

  it('flags a range whose merged side reaches past the loaded log', () => {
    const truncated = graph([
      ['m', ['c', 'x']],
      ['x', ['w']],
      ['c', ['b']],
      ['b', ['a']]
    ])
    const range = selectionRange(truncated, { kind: 'pick', anchor: 'c', end: 'm' })
    expect([...(range?.included ?? [])].sort()).toEqual(['c', 'm', 'x'])
    expect(range?.partial).toBe(true)
    expect(selectionRange(merged, { kind: 'pick', anchor: 'c', end: 'm' })?.partial).toBe(false)
    expect(selectionRange(truncated, { kind: 'pick', anchor: 'b', end: 'b' })?.partial).toBe(false)
  })

  it('refuses two commits on parallel lines', () => {
    const range = selectionRange(merged, { kind: 'pick', anchor: 'c', end: 'x' })
    expect(range?.linear).toBe(false)
  })

  it('selects a branch from its merge base and flags a base outside the loaded log', () => {
    const inside = selectionRange(linear, { kind: 'branch', branch: 'main', base: 'b', head: 'e' })
    expect([...(inside?.included ?? [])].sort()).toEqual(['c', 'd', 'e'])
    expect(inside?.partial).toBe(false)

    const outside = selectionRange(linear, { kind: 'branch', branch: 'main', base: 'z', head: 'e' })
    expect(outside?.partial).toBe(true)
  })

  it('is empty when a pick is no longer in the log', () => {
    expect(selectionRange(linear, { kind: 'pick', anchor: 'q', end: 'c' })).toBeNull()
    expect(selectionRange(linear, null)).toBeNull()
  })
})

describe('extendSelection', () => {
  it('starts a pick, then moves only its end', () => {
    const first = extendSelection(null, 'c')
    expect(first).toEqual({ kind: 'pick', anchor: 'c', end: 'c' })
    expect(extendSelection(first, 'e')).toEqual({ kind: 'pick', anchor: 'c', end: 'e' })
    expect(extendSelection({ kind: 'branch', branch: 'main', base: 'a', head: 'e' }, 'd')).toEqual({
      kind: 'pick',
      anchor: 'd',
      end: 'd'
    })
  })
})

describe('headOf', () => {
  it('finds the commit HEAD points at, attached or detached', () => {
    expect(
      headOf([
        { hash: 'a', refs: 'origin/main' },
        { hash: 'b', refs: 'HEAD -> main, tag: v1' }
      ])
    ).toBe('b')
    expect(
      headOf([
        { hash: 'a', refs: 'main' },
        { hash: 'b', refs: 'HEAD' }
      ])
    ).toBe('b')
  })

  it('does not mistake a remote HEAD for the checkout', () => {
    expect(headOf([{ hash: 'a', refs: 'origin/HEAD, origin/main' }])).toBeNull()
  })
})

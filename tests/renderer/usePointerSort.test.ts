import { describe, expect, it } from 'vitest'
import { sortOffset, sortTarget } from '@renderer/usePointerSort'

describe('sortTarget', () => {
  const spans = [
    { left: 0, right: 20 },
    { left: 24, right: 44 },
    { left: 48, right: 68 },
    { left: 72, right: 92 }
  ]

  it('moves forward once the right edge passes a neighbour center', () => {
    expect(sortTarget(spans, 0, 0)).toBe(0)
    expect(sortTarget(spans, 0, 13)).toBe(0)
    expect(sortTarget(spans, 0, 15)).toBe(1)
    expect(sortTarget(spans, 0, 72)).toBe(3)
  })

  it('moves backward once the left edge passes a neighbour center', () => {
    expect(sortTarget(spans, 3, -13)).toBe(3)
    expect(sortTarget(spans, 3, -15)).toBe(2)
    expect(sortTarget(spans, 3, -72)).toBe(0)
  })

  it('moves a wide item backward as soon as its leading edge crosses', () => {
    const wide = [
      { left: 0, right: 20 },
      { left: 24, right: 224 }
    ]
    expect(sortTarget(wide, 1, -15)).toBe(0)
  })
})

describe('sortOffset', () => {
  it('shifts the items between the origin and the target toward the origin', () => {
    expect([0, 1, 2, 3].map((i) => sortOffset(i, 0, 2, 20))).toEqual([0, -20, -20, 0])
    expect([0, 1, 2, 3].map((i) => sortOffset(i, 3, 1, 20))).toEqual([0, 20, 20, 0])
    expect([0, 1, 2].map((i) => sortOffset(i, 1, 1, 20))).toEqual([0, 0, 0])
  })
})

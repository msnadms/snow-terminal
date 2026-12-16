import { describe, expect, it } from 'vitest'
import { mockReviews } from '../src/main/reviewMock'

describe('mockReviews', () => {
  const { items, errors } = mockReviews(0)
  const byNumber = new Map(items.map((item) => [item.number, item]))

  it('covers every queue state through the real parsers', () => {
    expect(byNumber.get(101)).toMatchObject({ requests: [{ kind: 'you' }], waiting: true })
    expect(byNumber.get(102)?.waiting).toBe(false)
    expect(byNumber.get(103)).toMatchObject({
      requests: [{ kind: 'team', team: 'Web' }],
      waiting: true
    })
    expect(byNumber.get(104)?.waiting).toBe(false)
    expect(byNumber.get(105)).toMatchObject({
      requests: [{ kind: 'team', team: 'Web' }],
      waiting: false
    })
    expect(byNumber.get(106)).toMatchObject({ draft: true, waiting: true })
    expect(byNumber.has(107)).toBe(false)
    expect(byNumber.get(108)).toMatchObject({
      requests: [{ kind: 'team', team: 'Code Reviewers' }],
      waiting: true
    })
    expect(byNumber.has(109)).toBe(false)
    expect(byNumber.has(110)).toBe(false)
    expect(byNumber.has(111)).toBe(false)
    expect(byNumber.get(42)?.requests).toEqual([{ kind: 'team', team: 'frontend' }])
    expect(byNumber.get(43)).toMatchObject({ draft: true, checks: 'failed' })
    expect(errors).toHaveLength(1)
  })

  it('opens fixture pages instead of real hosts', () => {
    for (const item of items) expect(item.url.startsWith('data:text/html')).toBe(true)
    expect(decodeURIComponent(byNumber.get(101)?.url ?? '')).toContain('Add retry policy')
  })

  it('rotates the draft head commit over time', () => {
    const later = mockReviews(5 * 60_000).items.find((item) => item.number === 106)
    expect(later?.headSha).not.toBe(byNumber.get(106)?.headSha)
  })
})

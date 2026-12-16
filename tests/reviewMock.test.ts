import { describe, expect, it } from 'vitest'
import { mockReviews } from '../src/main/reviewMock'

describe('mockReviews', () => {
  const { items, errors } = mockReviews(0)
  const byNumber = new Map(items.map((item) => [item.number, item]))

  it('covers every queue state through the real parsers', () => {
    expect(byNumber.get(101)?.requests).toEqual([{ kind: 'you' }])
    expect(byNumber.has(102)).toBe(false)
    expect(byNumber.get(103)?.requests).toEqual([{ kind: 'team', team: 'Web' }])
    expect(byNumber.has(104)).toBe(false)
    expect(byNumber.has(105)).toBe(false)
    expect(byNumber.get(106)?.draft).toBe(true)
    expect(byNumber.has(107)).toBe(false)
    expect(byNumber.get(108)?.requests).toEqual([{ kind: 'team', team: 'Code Reviewers' }])
    expect(byNumber.has(109)).toBe(false)
    expect(byNumber.has(110)).toBe(false)
    expect(byNumber.has(111)).toBe(false)
    expect(byNumber.get(42)?.requests).toEqual([{ kind: 'team', team: 'frontend' }])
    expect(byNumber.get(43)).toMatchObject({ draft: true, checks: 'failed' })
    expect(errors).toHaveLength(1)
  })

  it('lists your own pull requests with each review verdict', () => {
    const { mine } = mockReviews(0)
    expect(mine.map((item) => [item.number, item.verdict])).toEqual([
      [107, 'waiting'],
      [112, 'changes'],
      [113, 'approved'],
      [44, 'approved'],
      [45, 'changes']
    ])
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

import { describe, expect, it } from 'vitest'
import {
  reviewMark,
  reviewSections,
  reviewTeams,
  stepReview,
  visibleReviews,
  type ReviewItem,
  type ReviewSeenMap
} from '@renderer/reviewModel'

function item(key: string, overrides: Partial<ReviewItem> = {}): ReviewItem {
  return {
    key,
    forge: 'github',
    source: 'github.com',
    repo: 'o/r',
    number: 1,
    title: key,
    author: 'kim',
    url: `https://github.com/o/r/pull/${key}`,
    headSha: `${key}-sha`,
    draft: false,
    activityAt: '2026-12-01T00:00:00Z',
    requests: [{ kind: 'you' }],
    waiting: true,
    checks: null,
    ...overrides
  }
}

describe('reviewMark', () => {
  it('is new, updated or seen by head commit', () => {
    const seen: ReviewSeenMap = { a: { headSha: 'a-sha', at: 1 }, b: { headSha: 'old', at: 1 } }
    expect(reviewMark(item('a'), seen)).toBe('seen')
    expect(reviewMark(item('b'), seen)).toBe('updated')
    expect(reviewMark(item('c'), seen)).toBe('new')
  })
})

describe('reviewSections', () => {
  it('splits by request and waiting, newest first regardless of seen state', () => {
    const sections = reviewSections([
      item('old', { activityAt: '2026-12-09T00:00:00Z' }),
      item('fresh', { activityAt: '2026-12-02T00:00:00Z' }),
      item('newer', { activityAt: '2026-12-05T00:00:00Z' }),
      item('team', { requests: [{ kind: 'team', team: 'web' }] }),
      item('done', { waiting: false })
    ])
    expect(sections.map((section) => [section.key, section.items.map((i) => i.key)])).toEqual([
      ['you', ['old', 'newer', 'fresh']],
      ['teams', ['team']],
      ['reviewed', ['done']]
    ])
  })
})

describe('reviewTeams', () => {
  it('joins distinct team names', () => {
    expect(
      reviewTeams(
        item('x', {
          requests: [
            { kind: 'you' },
            { kind: 'team', team: 'web' },
            { kind: 'team', team: 'web' },
            { kind: 'team', team: 'api' }
          ]
        })
      )
    ).toBe('web, api')
  })
})

describe('keyboard stepping', () => {
  const sections = reviewSections([item('a'), item('b'), item('c', { waiting: false })])
  const visible = visibleReviews(sections, new Set(['reviewed']))

  it('skips collapsed sections', () => {
    expect(visible.map((i) => i.key)).toEqual(['a', 'b'])
  })

  it('starts at an end and clamps', () => {
    expect(stepReview(visible, null, 1)?.key).toBe('a')
    expect(stepReview(visible, null, -1)?.key).toBe('b')
    expect(stepReview(visible, 'b', 1)?.key).toBe('b')
    expect(stepReview(visible, 'b', -1)?.key).toBe('a')
    expect(stepReview([], null, 1)).toBeNull()
  })
})

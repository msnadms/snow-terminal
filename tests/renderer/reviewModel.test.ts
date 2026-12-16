import { describe, expect, it } from 'vitest'
import {
  createdPullRequest,
  findPullRequest,
  pullRequestRef,
  reviewMark,
  sameRef,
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
  it('splits by request, newest first regardless of seen state', () => {
    const sections = reviewSections([
      item('old', { activityAt: '2026-12-09T00:00:00Z' }),
      item('fresh', { activityAt: '2026-12-02T00:00:00Z' }),
      item('newer', { activityAt: '2026-12-05T00:00:00Z' }),
      item('team', { requests: [{ kind: 'team', team: 'web' }] })
    ])
    expect(sections.map((section) => [section.key, section.items.map((i) => i.key)])).toEqual([
      ['you', ['old', 'newer', 'fresh']],
      ['teams', ['team']]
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
  const sections = reviewSections([
    item('a'),
    item('b'),
    item('c', { requests: [{ kind: 'team', team: 'web' }] })
  ])
  const visible = visibleReviews(sections, new Set(['teams']))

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

describe('pullRequestRef', () => {
  it('reads GitHub and Azure DevOps pull request pages', () => {
    expect(pullRequestRef('https://github.com/O/R/pull/12/files')).toEqual({
      repo: 'o/r',
      number: 12
    })
    expect(
      pullRequestRef('https://dev.azure.com/org/My%20Proj/_git/repo/pullrequest/7?_a=files')
    ).toEqual({ repo: 'my proj/_git/repo', number: 7 })
    expect(pullRequestRef('https://github.com/o/r/pulls')).toBeNull()
    expect(pullRequestRef('not a url')).toBeNull()
  })

  it('matches a sweep item spelled differently', () => {
    expect(
      sameRef(
        pullRequestRef('https://org.visualstudio.com/My%20Proj/_git/repo/pullrequest/7'),
        pullRequestRef('https://dev.azure.com/org/my proj/_git/Repo/pullrequest/7')
      )
    ).toBe(true)
    expect(sameRef(null, null)).toBe(false)
  })

  it('matches an Azure repo whose remote omits the project', () => {
    expect(
      sameRef(
        pullRequestRef('https://dev.azure.com/contoso/_git/billing/pullrequest/12'),
        pullRequestRef('https://dev.azure.com/contoso/billing/_git/billing/pullrequest/12')
      )
    ).toBe(true)
  })

  it('prefers the exact repository when two share a name', () => {
    const items = [
      { url: 'https://github.com/a/r/pull/5' },
      { url: 'https://github.com/b/r/pull/5' }
    ]
    expect(findPullRequest(items, { repo: 'b/r', number: 5 })).toBe(items[1])
    expect(findPullRequest(items, { repo: 'c/r', number: 5 })).toBe(items[0])
    expect(findPullRequest(items, { repo: 'b/r', number: 6 })).toBeUndefined()
  })
})

describe('createdPullRequest', () => {
  const github = 'https://github.com/o/r/compare/main...feat/x?expand=1'
  const azure =
    'https://dev.azure.com/org/proj/_git/repo/pullrequestcreate?sourceRef=feat%2Fx&targetRef=main'

  it('recognizes the page the create form lands on', () => {
    expect(createdPullRequest('https://github.com/o/r/pull/42', github)).toEqual({
      repo: 'o/r',
      number: 42
    })
    expect(
      createdPullRequest('https://dev.azure.com/org/proj/_git/repo/pullrequest/9', azure)
    ).toEqual({ repo: 'proj/_git/repo', number: 9 })
  })

  it('follows a fork into its upstream and an Azure repo into its project', () => {
    expect(createdPullRequest('https://github.com/upstream/r/pull/321', github)).toEqual({
      repo: 'upstream/r',
      number: 321
    })
    expect(
      createdPullRequest(
        'https://dev.azure.com/org/billing/_git/billing/pullrequest/12',
        'https://dev.azure.com/org/_git/billing/pullrequestcreate?sourceRef=feat'
      )
    ).toEqual({ repo: 'billing/_git/billing', number: 12 })
  })

  it('ignores the create page itself and other repositories', () => {
    expect(createdPullRequest(github, github)).toBeNull()
    expect(createdPullRequest('https://github.com/o/other/pull/42', github)).toBeNull()
    expect(
      createdPullRequest('https://github.com/o/r/pull/42', 'https://example.com/new')
    ).toBeNull()
  })
})

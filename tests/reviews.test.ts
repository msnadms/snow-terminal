import { describe, expect, it } from 'vitest'
import {
  azureIterationsUrl,
  azureLastPush,
  azureReviewerPullsUrl,
  azureReviewItems,
  azureTeamsOf,
  azureUserId,
  githubReviewItems,
  reviewSourcesOf,
  withActivity
} from '../src/main/reviewItems'
import { parseSeen, withSeen } from '../src/main/reviewQueue'

const origin = 'https://dev.azure.com/org'
const me = 'AAAA-1'
const team = { id: 'team-1', name: 'Platform' }

function pull(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pullRequestId: 7,
    status: 'active',
    title: 'Fix it',
    isDraft: false,
    creationDate: '2026-12-01T00:00:00Z',
    createdBy: { id: 'someone', displayName: 'Sam' },
    repository: { name: 'api', project: { name: 'Core Team' } },
    lastMergeSourceCommit: { commitId: 'abc' },
    reviewers: [],
    ...overrides
  }
}

function githubPull(
  number: number,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    isDraft: false,
    updatedAt: '2026-12-02T00:00:00Z',
    headRefOid: `sha${number}`,
    author: { login: 'kim' },
    repository: { nameWithOwner: 'o/r' },
    reviewRequests: { nodes: [] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] },
    ...overrides
  }
}

describe('reviewSourcesOf', () => {
  it('dedupes GitHub hosts and Azure orgs, preferring an https remote', () => {
    const sources = reviewSourcesOf([
      { cwd: '/a', remote: 'git@github.com:o/a.git' },
      { cwd: '/b', remote: 'https://github.com/o/b.git' },
      { cwd: '/c', remote: 'git@ssh.dev.azure.com:v3/org/proj/repo' },
      { cwd: '/d', remote: 'https://org@dev.azure.com/org/proj/_git/other' },
      { cwd: '/e', remote: 'https://gitlab.com/o/e.git' }
    ])
    expect(sources).toEqual([
      { kind: 'github', host: 'github.com' },
      {
        kind: 'azure',
        origin: 'https://dev.azure.com/org',
        cwd: '/d',
        remote: 'https://org@dev.azure.com/org/proj/_git/other'
      }
    ])
  })

  it('treats an organization reached through visualstudio.com and dev.azure.com as one', () => {
    const sources = reviewSourcesOf([
      { cwd: '/a', remote: 'https://Org.visualstudio.com/DefaultCollection/proj/_git/a' },
      { cwd: '/b', remote: 'https://dev.azure.com/org/proj/_git/b' }
    ])
    expect(sources).toHaveLength(1)
  })
})

describe('azureReviewItems keys', () => {
  it('keys a pull request on the organization, whichever origin found it', () => {
    const reviewers = [{ id: me, vote: 0 }]
    const [legacy] = azureReviewItems('https://org.visualstudio.com', [pull({ reviewers })], me, [])
    const [modern] = azureReviewItems(origin, [pull({ reviewers })], me, [])
    expect(legacy.key).toBe(modern.key)
  })
})

describe('githubReviewItems', () => {
  it('marks direct requests as yours and the rest as team requests', () => {
    const body = {
      data: {
        direct: { nodes: [githubPull(1)] },
        requested: {
          nodes: [
            githubPull(1),
            githubPull(2, {
              reviewRequests: {
                nodes: [
                  { requestedReviewer: { __typename: 'Team', name: 'web' } },
                  { requestedReviewer: { __typename: 'User' } }
                ]
              }
            }),
            githubPull(3)
          ]
        }
      }
    }
    const items = githubReviewItems(body, 'github.com')
    expect(items.map((item) => [item.number, item.requests])).toEqual([
      [1, [{ kind: 'you' }]],
      [2, [{ kind: 'team', team: 'web' }]],
      [3, [{ kind: 'team', team: 'a team' }]]
    ])
    expect(items[0]).toMatchObject({
      key: 'github:github.com/o/r#1',
      headSha: 'sha1',
      checks: 'failed',
      waiting: true,
      author: 'kim'
    })
  })

  it('throws the GraphQL error when no search came back', () => {
    expect(() => githubReviewItems({ errors: [{ message: 'nope' }] }, 'github.com')).toThrow('nope')
  })
})

describe('Azure DevOps parsing', () => {
  it('reads the signed-in user and teams', () => {
    expect(azureUserId({ authenticatedUser: { id: me } })).toBe(me)
    expect(azureUserId({})).toBeNull()
    expect(azureTeamsOf({ value: [{ id: 'x', name: 'X' }, { name: 'no id' }] })).toEqual([
      { id: 'x', name: 'X' }
    ])
  })

  it('builds the reviewer query', () => {
    expect(azureReviewerPullsUrl(origin, 'a b')).toBe(
      'https://dev.azure.com/org/_apis/git/pullrequests?searchCriteria.reviewerId=a%20b&searchCriteria.status=active&$top=100&api-version=7.1'
    )
  })

  it('waits on a direct request until you vote', () => {
    const waiting = azureReviewItems(
      origin,
      [pull({ reviewers: [{ id: 'aaaa-1', vote: 0 }] })],
      me,
      []
    )
    expect(waiting[0]).toMatchObject({
      requests: [{ kind: 'you' }],
      waiting: true,
      repo: 'Core Team/api',
      url: 'https://dev.azure.com/org/Core%20Team/_git/api/pullrequest/7',
      headSha: 'abc'
    })
    const voted = azureReviewItems(origin, [pull({ reviewers: [{ id: me, vote: 10 }] })], me, [])
    expect(voted[0].waiting).toBe(false)
  })

  it('waits on a team request until the group votes', () => {
    const entry = { id: 'team-1', displayName: '[Core Team]\\Platform', vote: 0 }
    const waiting = azureReviewItems(origin, [pull({ reviewers: [entry] })], me, [team])
    expect(waiting[0]).toMatchObject({
      requests: [{ kind: 'team', team: 'Platform' }],
      waiting: true
    })
    const groupVoted = azureReviewItems(
      origin,
      [pull({ reviewers: [{ ...entry, vote: 10 }] })],
      me,
      [team]
    )
    expect(groupVoted[0].waiting).toBe(false)
  })

  it('treats your vote on behalf of a group as a team request you have answered', () => {
    const items = azureReviewItems(
      origin,
      [
        pull({
          reviewers: [
            { id: 'team-1', displayName: 'Platform', vote: 0 },
            { id: me, vote: 5, votedFor: [{ id: 'team-1' }] }
          ]
        })
      ],
      me,
      [team]
    )
    expect(items[0]).toMatchObject({
      requests: [{ kind: 'team', team: 'Platform' }],
      waiting: false
    })
  })

  it('skips your own, inactive and duplicate pull requests', () => {
    const reviewers = [{ id: me, vote: 0 }]
    const items = azureReviewItems(
      origin,
      [
        pull({ reviewers }),
        pull({ reviewers }),
        pull({ pullRequestId: 8, reviewers, createdBy: { id: me } }),
        pull({ pullRequestId: 9, reviewers, status: 'completed' }),
        pull({ pullRequestId: 10, reviewers: [] })
      ],
      me,
      []
    )
    expect(items.map((item) => item.number)).toEqual([7])
  })
})

describe('Azure DevOps activity', () => {
  const reviewers = [{ id: me, vote: 0 }]

  it('builds the iterations url from the item', () => {
    const [item] = azureReviewItems(origin, [pull({ reviewers })], me, [])
    expect(azureIterationsUrl(item)).toBe(
      'https://dev.azure.com/org/Core%20Team/_apis/git/repositories/api/pullRequests/7/iterations?api-version=7.1'
    )
  })

  it('takes the newest push and moves activity forward only', () => {
    const [item] = azureReviewItems(origin, [pull({ reviewers })], me, [])
    expect(item.activityAt).toBe('2026-12-01T00:00:00.000Z')
    const pushed = azureLastPush({
      value: [
        { createdDate: '2026-12-03T10:00:00.1234567Z' },
        { createdDate: '2026-12-09T08:30:00Z' },
        { createdDate: 'not a date' }
      ]
    })
    expect(pushed).toBe('2026-12-09T08:30:00.000Z')
    expect(withActivity(item, pushed).activityAt).toBe(pushed)
    expect(withActivity(item, '')).toBe(item)
    expect(withActivity(item, '2026-11-01T00:00:00.000Z')).toBe(item)
  })

  it('compares against GitHub on one time format', () => {
    const [github] = githubReviewItems(
      { data: { direct: { nodes: [githubPull(1)] }, requested: { nodes: [] } } },
      'github.com'
    )
    expect(github.activityAt).toBe('2026-12-02T00:00:00.000Z')
  })
})

describe('seen state', () => {
  it('parses only well-formed entries', () => {
    const seen = parseSeen({
      seen: { a: { headSha: 'x', at: 1 }, b: { headSha: 2, at: 1 }, c: 'no' }
    })
    expect(Object.keys(seen)).toEqual(['a'])
    expect(parseSeen(null)).toEqual({})
  })

  it('keeps the newest entries when capping', () => {
    let seen = parseSeen(null)
    for (let i = 0; i < 510; i++) seen = withSeen(seen, `k${i}`, 'sha', i)
    expect(Object.keys(seen)).toHaveLength(500)
    expect(seen.k509).toBeDefined()
    expect(seen.k0).toBeUndefined()
  })
})

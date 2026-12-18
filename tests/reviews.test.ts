import { describe, expect, it } from 'vitest'
import {
  azureAuthoredItems,
  azureChecks,
  azureIdentitiesUrl,
  azureItemProject,
  azureProjectIds,
  azureMembershipOf,
  azureMembershipUrl,
  azureIterationsUrl,
  azureLastPush,
  azurePoliciesUrl,
  azurePullsUrl,
  azureRequiredGroups,
  azureRequiredReviewerIds,
  azureReviewItems,
  azureUserId,
  createdSince,
  githubAuthoredItems,
  githubReviewItems,
  githubReviewQuery,
  githubReviewTruncated,
  reviewSourcesOf,
  withActivity
} from '../src/main/reviewItems'
import {
  parseSeen,
  readAge,
  withLastGood,
  withSeen,
  type SourceResult
} from '../src/main/reviewQueue'
import type { ReviewItem } from '../src/main/reviewTypes'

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
        remote: 'https://org@dev.azure.com/org/proj/_git/other',
        projects: ['proj']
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

  it('collects every cloned project of an organization, decoded and deduped', () => {
    const [source] = reviewSourcesOf([
      { cwd: '/a', remote: 'https://dev.azure.com/org/Core%20Team/_git/a' },
      { cwd: '/b', remote: 'git@ssh.dev.azure.com:v3/org/Shop/b' },
      { cwd: '/c', remote: 'https://dev.azure.com/org/core%20team/_git/c' },
      { cwd: '/d', remote: 'https://dev.azure.com/org/Bad%ZZ/_git/d' }
    ])
    expect(source).toMatchObject({ kind: 'azure', projects: ['Core Team', 'Shop', 'Bad%ZZ'] })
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
      author: 'kim'
    })
  })

  it('reports a search that found more than it returned', () => {
    const full = {
      data: {
        direct: { issueCount: 1, nodes: [githubPull(1)] },
        requested: { issueCount: 0, nodes: [] }
      }
    }
    const cut = {
      data: {
        direct: { issueCount: 1, nodes: [githubPull(1)] },
        requested: { issueCount: 60, nodes: [githubPull(2)] }
      }
    }
    const unresolved = {
      data: {
        direct: { issueCount: 3, nodes: [githubPull(1), null, null] },
        requested: { issueCount: 0, nodes: [] }
      }
    }
    expect(githubReviewTruncated(full)).toBe(false)
    expect(githubReviewTruncated(unresolved)).toBe(false)
    expect(githubReviewTruncated(cut)).toBe(true)
  })

  it('reads your own pull requests from the authored search', () => {
    const body = {
      data: {
        direct: { issueCount: 0, nodes: [] },
        requested: { issueCount: 0, nodes: [] },
        mine: {
          issueCount: 70,
          nodes: [
            githubPull(5, { reviewDecision: 'APPROVED' }),
            githubPull(6, { reviewDecision: 'CHANGES_REQUESTED' }),
            githubPull(7, { reviewDecision: 'REVIEW_REQUIRED' }),
            githubPull(8, { reviewDecision: null }),
            githubPull(5)
          ]
        }
      }
    }
    const items = githubAuthoredItems(body, 'github.com')
    expect(items.map((item) => [item.number, item.verdict])).toEqual([
      [5, 'approved'],
      [6, 'changes'],
      [7, 'waiting'],
      [8, null]
    ])
    expect(items[0]).toMatchObject({ requests: [] })
    expect(githubReviewItems(body, 'github.com')).toEqual([])
    expect(githubReviewTruncated(body)).toBe(false)
    expect(githubReviewTruncated(body, ['mine'])).toBe(true)
  })

  it('throws the GraphQL error when no search came back', () => {
    expect(() => githubReviewItems({ errors: [{ message: 'nope' }] }, 'github.com')).toThrow('nope')
  })
})

describe('Azure DevOps parsing', () => {
  it('reads the signed-in user', () => {
    expect(azureUserId({ authenticatedUser: { id: me } })).toBe(me)
    expect(azureUserId({})).toBeNull()
  })

  it('builds the reviewer and creator queries', () => {
    const since = new Date('2026-06-16T00:00:00Z')
    const created =
      '&searchCriteria.minTime=2026-06-16T00%3A00%3A00.000Z&searchCriteria.queryTimeRangeType=created'
    expect(azurePullsUrl(origin, 'reviewerId', 'a b', since)).toBe(
      `https://dev.azure.com/org/_apis/git/pullrequests?searchCriteria.reviewerId=a%20b&searchCriteria.status=active${created}&$top=100&api-version=7.1`
    )
    expect(azurePullsUrl(origin, 'reviewerId', 'a', since, 200)).toBe(
      `https://dev.azure.com/org/_apis/git/pullrequests?searchCriteria.reviewerId=a&searchCriteria.status=active${created}&$top=100&$skip=200&api-version=7.1`
    )
    expect(azurePullsUrl(origin, 'creatorId', 'a', null)).toBe(
      `https://dev.azure.com/org/_apis/git/pullrequests?searchCriteria.creatorId=a&searchCriteria.status=active&$top=100&api-version=7.1`
    )
  })

  it('keeps every pull request without a cutoff', () => {
    const pulls = [{ pullRequestId: 1, creationDate: '2020-01-01T00:00:00Z' }]
    expect(createdSince(pulls, null)).toEqual(pulls)
  })

  it('drops pull requests created before the cutoff', () => {
    const since = new Date('2026-06-16T00:00:00Z')
    const pulls = [
      { pullRequestId: 1, creationDate: '2026-06-15T23:59:59Z' },
      { pullRequestId: 2, creationDate: '2026-06-16T00:00:00Z' },
      { pullRequestId: 3 }
    ]
    expect(createdSince(pulls, since).map((pull) => pull.pullRequestId)).toEqual([2, 3])
  })

  it('limits the GitHub review searches, not your own, to the cutoff', () => {
    const query = githubReviewQuery(new Date('2026-06-16T12:00:00Z'))
    expect(query.match(/created:>=2026-06-16 /g)).toHaveLength(2)
    expect(query).toMatch(/mine: search\(query: "[^"]*author:@me"/)
    expect(query).not.toMatch(/mine: search\(query: "[^"]*created:/)
    expect(query).toContain('fragment pull on PullRequest')
  })

  it('lists only your own active pull requests as authored, with a review verdict', () => {
    const mine = { createdBy: { id: me.toLowerCase(), displayName: 'You' } }
    const items = azureAuthoredItems(
      origin,
      [
        pull({ ...mine, pullRequestId: 1, reviewers: [{ id: 'x', vote: 10 }] }),
        pull({
          ...mine,
          pullRequestId: 2,
          reviewers: [
            { id: 'x', vote: 10 },
            { id: 'y', vote: -5 }
          ]
        }),
        pull({
          ...mine,
          pullRequestId: 3,
          reviewers: [
            { id: 'x', vote: 10 },
            { id: 'g', vote: 0, isRequired: true }
          ]
        }),
        pull({ ...mine, pullRequestId: 4, reviewers: [] }),
        pull({ ...mine, pullRequestId: 4 }),
        pull({ ...mine, pullRequestId: 5, status: 'completed' }),
        pull({ pullRequestId: 6 })
      ],
      me
    )
    expect(items.map((item) => [item.number, item.verdict])).toEqual([
      [1, 'approved'],
      [2, 'changes'],
      [3, 'waiting'],
      [4, 'waiting']
    ])
    expect(items[0]).toMatchObject({ requests: [], author: 'You' })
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
      repo: 'Core Team/api',
      url: 'https://dev.azure.com/org/Core%20Team/_git/api/pullrequest/7',
      headSha: 'abc'
    })
    const voted = azureReviewItems(origin, [pull({ reviewers: [{ id: me, vote: 10 }] })], me, [])
    expect(voted).toEqual([])
    const declined = azureReviewItems(
      origin,
      [pull({ reviewers: [{ id: me, vote: 0, hasDeclined: true }] })],
      me,
      []
    )
    expect(declined).toEqual([])
  })

  it('drops a team request once the group votes without you', () => {
    const entry = { id: 'team-1', displayName: '[Core Team]\\Platform', vote: 0 }
    const waiting = azureReviewItems(origin, [pull({ reviewers: [entry] })], me, [team])
    expect(waiting[0].requests).toEqual([{ kind: 'team', team: 'Platform' }])
    const groupVoted = azureReviewItems(
      origin,
      [pull({ reviewers: [{ ...entry, vote: 10 }] })],
      me,
      [team]
    )
    expect(groupVoted).toEqual([])
  })

  it('drops a team request you answered on behalf of the group', () => {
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
    expect(items).toEqual([])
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

describe('Azure DevOps group membership', () => {
  it('builds identity URLs on the vssps host for either org spelling', () => {
    expect(azureMembershipUrl('https://org.visualstudio.com', me)).toBe(
      'https://vssps.dev.azure.com/org/_apis/identities?identityIds=AAAA-1&queryMembership=expandedUp&api-version=7.1'
    )
    expect(azureIdentitiesUrl(origin, ['g-1', 'g-2'])).toBe(
      'https://vssps.dev.azure.com/org/_apis/identities?identityIds=g-1,g-2&api-version=7.1'
    )
  })

  it('builds the policy URL', () => {
    expect(azurePoliciesUrl(origin, 'Core Team')).toBe(
      'https://dev.azure.com/org/Core%20Team/_apis/policy/configurations?policyType=fd2167ab-b0be-447a-8ec8-39368250530e&$top=500&api-version=7.1'
    )
    expect(azurePoliciesUrl(origin, 'Core', 'a b/1')).toBe(
      'https://dev.azure.com/org/Core/_apis/policy/configurations?policyType=fd2167ab-b0be-447a-8ec8-39368250530e&$top=500&continuationToken=a%20b%2F1&api-version=7.1'
    )
  })

  it('reads required reviewer ids from enabled required reviewer policies', () => {
    const type = { id: 'FD2167AB-B0BE-447A-8EC8-39368250530E' }
    expect(
      azureRequiredReviewerIds({
        value: [
          { isEnabled: true, type, settings: { requiredReviewerIds: ['G1', 'g2'] } },
          { isEnabled: true, type, settings: { requiredReviewerIds: ['g1', 7] } },
          { isEnabled: false, type, settings: { requiredReviewerIds: ['off'] } },
          { isEnabled: true, isDeleted: true, type, settings: { requiredReviewerIds: ['gone'] } },
          { isEnabled: true, type: { id: 'other' }, settings: { requiredReviewerIds: ['x'] } },
          { isEnabled: true, type, settings: {} }
        ]
      })
    ).toEqual(['g1', 'g2'])
  })

  it('reads memberOf as strings or descriptor objects, deduped', () => {
    expect(
      azureMembershipOf({
        value: [
          {
            id: me,
            memberOf: [
              'Microsoft.TeamFoundation.Identity;S-1-9-1',
              { identityType: 'Microsoft.TeamFoundation.Identity', identifier: 'S-1-9-1' },
              { identityType: 'Microsoft.TeamFoundation.Identity', identifier: 'S-1-9-2' },
              7
            ]
          }
        ]
      })
    ).toEqual([
      'Microsoft.TeamFoundation.Identity;S-1-9-1',
      'Microsoft.TeamFoundation.Identity;S-1-9-2'
    ])
    expect(() => azureMembershipOf({ value: [] })).toThrow()
  })

  it('keeps only required reviewer groups you belong to, minus everyone groups', () => {
    const descriptor = (n: number): string => `Microsoft.TeamFoundation.Identity;S-1-9-${n}`
    expect(
      azureRequiredGroups(
        {
          value: [
            {
              id: 'g1',
              descriptor: descriptor(1),
              providerDisplayName: '[Shop]\\Code Reviewers',
              isContainer: true
            },
            {
              id: 'g2',
              descriptor: descriptor(2),
              providerDisplayName: '[Shop]\\Project Valid Users'
            },
            { id: 'g3', descriptor: descriptor(3), providerDisplayName: '[Shop]\\DBA' },
            { id: 'g4', descriptor: descriptor(4), providerDisplayName: 'Old', isActive: false },
            { id: 'u1', descriptor: descriptor(5), providerDisplayName: 'Kim', isContainer: false },
            {
              id: 'G1',
              descriptor: {
                identityType: 'Microsoft.TeamFoundation.Identity',
                identifier: 'S-1-9-1'
              },
              customDisplayName: 'Duplicate'
            },
            null
          ]
        },
        [1, 2, 4, 5].map(descriptor).map((text) => text.toUpperCase())
      )
    ).toEqual([{ id: 'g1', name: 'Code Reviewers' }])
  })

  it('lists a pull request waiting on a required reviewer group', () => {
    const items = azureReviewItems(
      origin,
      [
        {
          pullRequestId: 9,
          status: 'active',
          createdBy: { id: 'other' },
          repository: { name: 'r', project: { name: 'Shop' } },
          reviewers: [
            { id: 'g1', displayName: '[Shop]\\Code Reviewers', isRequired: true, vote: 0 }
          ]
        }
      ],
      me,
      [{ id: 'g1', name: 'Code Reviewers' }]
    )
    expect(items[0].requests).toEqual([{ kind: 'team', team: 'Code Reviewers' }])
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

  it('finds each item its project id', () => {
    const id = '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c'
    const pulls = [
      pull({ reviewers, repository: { name: 'api', project: { name: 'Core Team', id } } }),
      pull({ pullRequestId: 8, reviewers, repository: { name: 'web', project: { name: 'X' } } })
    ]
    const [first, second] = azureReviewItems(origin, pulls, me, [])
    const ids = azureProjectIds(pulls)
    expect(ids.get(azureItemProject(first))).toBe(id)
    expect(ids.get(azureItemProject(second))).toBeUndefined()
  })

  it('rolls up build and status policies only', () => {
    const evaluation = (type: string, status: string, isEnabled = true): unknown => ({
      status,
      configuration: { isEnabled, type: { id: type } }
    })
    const build = '0609b952-1397-4640-95ec-e00a01b2c241'
    const status = 'CBDC66DA-9728-4AF8-AADA-9A5A32E4A226'
    const reviewersPolicy = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd'
    expect(azureChecks({ value: [] })).toBeNull()
    expect(azureChecks({ value: [evaluation(reviewersPolicy, 'queued')] })).toBeNull()
    expect(
      azureChecks({ value: [evaluation(build, 'approved'), evaluation(reviewersPolicy, 'queued')] })
    ).toBe('passed')
    expect(
      azureChecks({ value: [evaluation(build, 'approved'), evaluation(status, 'running')] })
    ).toBe('pending')
    expect(
      azureChecks({ value: [evaluation(build, 'rejected'), evaluation(status, 'running')] })
    ).toBe('failed')
    expect(azureChecks({ value: [evaluation(build, 'rejected', false)] })).toBeNull()
    expect(azureChecks({ value: [evaluation(build, 'notApplicable')] })).toBeNull()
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

describe('withLastGood', () => {
  const item = { key: 'k' } as ReviewItem
  const good: SourceResult = { items: [item], mine: [], notes: [] }
  const previous = { at: 0, result: good }
  const failed: SourceResult = {
    items: [],
    error: { source: origin, error: 'Could not read', detail: 'boom' }
  }

  it('keeps the last successful items beside a failure, saying how old they are', () => {
    const result = withLastGood(failed, previous, 3 * 3_600_000 + 5_000)
    expect(result.items).toEqual([item])
    expect(result.error?.error).toBe('Could not read')
    expect(result.error?.detail).toMatch(/^boom\n\nShowing .*, 3 h ago\.$/)
  })

  it('passes a success or a first failure through', () => {
    expect(withLastGood(good, previous)).toBe(good)
    expect(withLastGood(failed)).toBe(failed)
  })

  it('words the age of a read', () => {
    expect(readAge(30_000)).toBe('less than a minute ago')
    expect(readAge(5 * 60_000)).toBe('5 min ago')
    expect(readAge(2 * 86_400_000)).toBe('2 d ago')
  })
})

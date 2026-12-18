import { describe, expect, it } from 'vitest'
import {
  authorization,
  azureRepoOf,
  detailKey,
  evaluationsUrl,
  openThreads,
  pickPull as pickAzurePull,
  policyChecks,
  projectIdOf,
  pullsUrl,
  reviewState as azureReview,
  summarize as summarizeAzure
} from '../src/main/azureDevOps'
import { webUrl } from '../src/main/forge'
import {
  contextCheck,
  githubPulls,
  githubRepoOf,
  pickPull as pickGithubPull,
  pullsQuery,
  pullsVariables
} from '../src/main/github'
import { credentialPassword } from '../src/main/pullRequests'

const url = (raw: string): URL => webUrl(raw) as URL

describe('azureRepoOf', () => {
  it.each([
    [
      'https://org@dev.azure.com/org/Proj/_git/repo',
      { origin: 'https://dev.azure.com/org', project: 'Proj', repository: 'repo' }
    ],
    [
      'git@ssh.dev.azure.com:v3/org/Proj/repo',
      { origin: 'https://dev.azure.com/org', project: 'Proj', repository: 'repo' }
    ],
    [
      'https://org.visualstudio.com/DefaultCollection/Proj/_git/repo',
      {
        origin: 'https://org.visualstudio.com/DefaultCollection',
        project: 'Proj',
        repository: 'repo'
      }
    ],
    [
      'https://org.visualstudio.com/Proj/_git/repo',
      { origin: 'https://org.visualstudio.com', project: 'Proj', repository: 'repo' }
    ],
    [
      'https://dev.azure.com/org/_git/repo',
      { origin: 'https://dev.azure.com/org', project: 'repo', repository: 'repo' }
    ],
    [
      'https://dev.azure.com/org/My%20Project/_git/my%20repo',
      { origin: 'https://dev.azure.com/org', project: 'My%20Project', repository: 'my%20repo' }
    ]
  ])('reads %s', (raw, expected) => {
    expect(azureRepoOf(url(raw))).toMatchObject(expected)
  })

  it('refuses other hosts and shapes', () => {
    expect(azureRepoOf(url('https://github.com/o/r'))).toBeNull()
    expect(azureRepoOf(url('https://dev.azure.com/org/proj'))).toBeNull()
    expect(azureRepoOf(url('https://evil.example/dev.azure.com/org/p/_git/r'))).toBeNull()
  })

  it('builds API URLs with an encoded source ref', () => {
    const repo = azureRepoOf(url('https://dev.azure.com/org/Proj/_git/repo'))!
    expect(pullsUrl(repo, 'feat/a b', 'active')).toContain(
      '/org/Proj/_apis/git/repositories/repo/pullrequests?searchCriteria.sourceRefName=refs%2Fheads%2Ffeat%2Fa%20b&searchCriteria.status=active&'
    )
    expect(evaluationsUrl(repo.origin, 'p-id', 7)).toBe(
      'https://dev.azure.com/org/p-id/_apis/policy/evaluations?artifactId=vstfs%3A%2F%2F%2FCodeReview%2FCodeReviewId%2Fp-id%2F7&api-version=7.1-preview.1'
    )
  })
})

describe('azure pull parsing', () => {
  const repo = azureRepoOf(url('https://dev.azure.com/org/Proj/_git/repo'))!

  it('prefers the active pull request, then the newest', () => {
    const old = { pullRequestId: 1, status: 'completed', creationDate: '2026-01-01' }
    const newer = { pullRequestId: 2, status: 'abandoned', creationDate: '2026-02-01' }
    const active = { pullRequestId: 3, status: 'active', creationDate: '2025-01-01' }
    expect(pickAzurePull([old, newer, active])?.pullRequestId).toBe(3)
    expect(pickAzurePull([old, newer])?.pullRequestId).toBe(2)
    expect(pickAzurePull([])).toBeNull()
  })

  it('keys cached details on head, merge commit, merge status, draft and votes', () => {
    const pull = {
      pullRequestId: 7,
      lastMergeSourceCommit: { commitId: 'abc' },
      lastMergeCommit: { commitId: 'm1' },
      mergeStatus: 'succeeded',
      reviewers: [
        { id: 'b', vote: 0 },
        { id: 'a', vote: 5 }
      ]
    }
    const key = detailKey(pull)
    expect(key).not.toBeNull()
    expect(detailKey({ ...pull, reviewers: [...pull.reviewers].reverse() })).toBe(key)
    expect(detailKey({ ...pull, lastMergeSourceCommit: { commitId: 'def' } })).not.toBe(key)
    expect(detailKey({ ...pull, lastMergeCommit: { commitId: 'm2' } })).not.toBe(key)
    expect(detailKey({ ...pull, mergeStatus: 'conflicts' })).not.toBe(key)
    expect(detailKey({ ...pull, isDraft: true })).not.toBe(key)
    expect(detailKey({ ...pull, reviewers: [{ id: 'a', vote: 10 }] })).not.toBe(key)
    expect(detailKey({ ...pull, lastMergeSourceCommit: undefined })).toBeNull()
  })

  it('derives review state from votes', () => {
    expect(azureReview([{ vote: 10 }, { vote: 0 }])).toBe('approved')
    expect(azureReview([{ vote: 10 }, { vote: 0, isRequired: true }])).toBe('pending')
    expect(azureReview([{ vote: 10 }, { vote: -5 }])).toBe('waiting')
    expect(azureReview([{ vote: -10 }, { vote: -5 }])).toBe('rejected')
    expect(azureReview(undefined)).toBe('pending')
  })

  it('maps enabled policy evaluations to checks', () => {
    expect(
      policyChecks([
        { status: 'approved', configuration: { type: { displayName: 'Build' } } },
        {
          status: 'running',
          configuration: { settings: { displayName: 'CI' }, type: { displayName: 'Build' } }
        },
        { status: 'rejected', configuration: { type: { displayName: 'Reviewers' } } },
        { status: 'notApplicable', configuration: { type: { displayName: 'Skip' } } },
        { status: 'approved', configuration: { isEnabled: false } }
      ])
    ).toEqual([
      { name: 'Build', state: 'passed' },
      { name: 'CI', state: 'pending' },
      { name: 'Reviewers', state: 'failed' }
    ])
  })

  it('counts only live text threads', () => {
    expect(
      openThreads([
        { status: 'active', comments: [{ commentType: 'text' }] },
        { status: 'pending', comments: [{ commentType: 'text' }] },
        { status: 'fixed', comments: [{ commentType: 'text' }] },
        { status: 'active', comments: [{ commentType: 'system' }] },
        { status: 'active', isDeleted: true, comments: [{ commentType: 'text' }] }
      ])
    ).toBe(2)
  })

  it('summarizes a pull request', () => {
    const pull = {
      pullRequestId: 42,
      title: 'Add thing',
      status: 'active',
      isDraft: true,
      mergeStatus: 'conflicts',
      reviewers: [{ vote: 5 }],
      repository: { project: { id: '0f8fad5b-d9cb-469f-a165-70867728950e' } }
    }
    expect(projectIdOf(pull)).toBe('0f8fad5b-d9cb-469f-a165-70867728950e')
    expect(projectIdOf({ repository: { project: { id: '../x' } } })).toBeNull()
    expect(summarizeAzure(repo, pull, [], 1)).toEqual({
      id: 42,
      title: 'Add thing',
      url: 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/42',
      state: 'draft',
      conflicts: true,
      review: 'approved',
      checks: [],
      threads: 1
    })
  })

  it('sends a JWT as a bearer token and anything else as basic auth', () => {
    expect(authorization('eyJhbGciOi.eyJzdWIi.c2ln')).toBe('Bearer eyJhbGciOi.eyJzdWIi.c2ln')
    expect(authorization('pat123')).toBe(`Basic ${Buffer.from(':pat123').toString('base64')}`)
  })
})

describe('credentialPassword', () => {
  it('takes the password only for the expected https host', () => {
    const output = 'protocol=https\nhost=dev.azure.com\nusername=me\npassword=secret\n'
    expect(credentialPassword(output, 'dev.azure.com')).toBe('secret')
    expect(credentialPassword(output, 'org.visualstudio.com')).toBeNull()
    expect(credentialPassword(output.replace('https', 'http'), 'dev.azure.com')).toBeNull()
    expect(credentialPassword('protocol=https\nhost=dev.azure.com\n', 'dev.azure.com')).toBeNull()
  })
})

describe('githubRepoOf', () => {
  it('reads github.com and enterprise hosts', () => {
    expect(githubRepoOf(url('git@github.com:o/r.git'))).toEqual({
      host: 'github.com',
      owner: 'o',
      name: 'r'
    })
    expect(githubRepoOf(url('https://github.acme.com/o/r'))?.host).toBe('github.acme.com')
    expect(githubRepoOf(url('https://notgithub.com/o/r'))).toBeNull()
    expect(githubRepoOf(url('https://github.com/o'))).toBeNull()
  })
})

describe('github pull parsing', () => {
  it('declares one aliased query per branch', () => {
    const query = pullsQuery(2)
    expect(query).toContain('$b0: String!, $r0: String!, $b1: String!, $r1: String!')
    expect(query).toContain('b1: pullRequests(headRefName: $b1')
    expect(query).toContain('r1: ref(qualifiedName: $r1) { associatedPullRequests(')
    expect(pullsVariables(['a', 'b'])).toEqual([
      ['b0', 'a'],
      ['r0', 'refs/heads/a'],
      ['b1', 'b'],
      ['r1', 'refs/heads/b']
    ])
  })

  it("finds the repository's own pull request when forks fill the name search", () => {
    const fork = { number: 1, state: 'OPEN', isCrossRepository: true, url: 'https://x/1' }
    const own = { number: 2, state: 'OPEN', isCrossRepository: false, url: 'https://x/2' }
    const body = {
      data: {
        repository: {
          b0: { nodes: [fork, fork, fork] },
          r0: { associatedPullRequests: { nodes: [own] } }
        }
      }
    }
    expect(githubPulls(body, ['a']).a?.id).toBe(2)
  })

  it('marks thread and check counts that were cut off', () => {
    const pull = {
      number: 3,
      state: 'OPEN',
      url: 'https://x/3',
      reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] },
      commits: {
        nodes: [
          { commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: true } } } } }
        ]
      }
    }
    const body = { data: { repository: { b0: { nodes: [pull] } } } }
    expect(githubPulls(body, ['a']).a).toMatchObject({ threadsMore: true, checksMore: true })
  })

  it('maps check runs and status contexts', () => {
    expect(contextCheck({ __typename: 'CheckRun', name: 'ci', status: 'IN_PROGRESS' })).toEqual({
      name: 'ci',
      state: 'pending'
    })
    expect(
      contextCheck({
        __typename: 'CheckRun',
        name: 'ci',
        status: 'COMPLETED',
        conclusion: 'SKIPPED'
      })
    ).toEqual({ name: 'ci', state: 'passed' })
    expect(
      contextCheck({
        __typename: 'CheckRun',
        name: 'ci',
        status: 'COMPLETED',
        conclusion: 'FAILURE'
      })
    ).toEqual({ name: 'ci', state: 'failed' })
    expect(contextCheck({ __typename: 'StatusContext', context: 'lint', state: 'ERROR' })).toEqual({
      name: 'lint',
      state: 'failed'
    })
  })

  it('summarizes each branch, preferring an open pull request', () => {
    const open = {
      number: 9,
      title: 'Feature',
      url: 'https://github.com/o/r/pull/9',
      state: 'OPEN',
      isDraft: false,
      mergeable: 'MERGEABLE',
      reviewDecision: 'CHANGES_REQUESTED',
      createdAt: '2026-01-01',
      reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }] },
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                contexts: {
                  nodes: [
                    {
                      __typename: 'CheckRun',
                      name: 'ci',
                      status: 'COMPLETED',
                      conclusion: 'SUCCESS'
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
    const merged = { ...open, number: 10, state: 'MERGED', createdAt: '2026-03-01' }
    const body = {
      data: {
        repository: { b0: { nodes: [merged, open] }, b1: { nodes: [] }, b2: { nodes: [merged] } }
      }
    }
    expect(githubPulls(body, ['feat', 'none', 'done'])).toEqual({
      feat: {
        id: 9,
        title: 'Feature',
        url: 'https://github.com/o/r/pull/9',
        state: 'active',
        conflicts: false,
        review: 'waiting',
        checks: [{ name: 'ci', state: 'passed' }],
        threads: 1
      },
      none: null,
      done: expect.objectContaining({ id: 10, state: 'completed', checks: null, threads: null })
    })
  })

  it('drops a pull request whose URL is not https', () => {
    const body = {
      data: { repository: { b0: { nodes: [{ number: 1, state: 'OPEN', url: 'javascript:x' }] } } }
    }
    expect(githubPulls(body, ['a'])).toEqual({ a: null })
  })
})

describe('pull request lookups ignore forks and failures', () => {
  it('skips an Azure pull request from a fork', () => {
    const fork = { pullRequestId: 1, status: 'active', forkSource: { name: 'refs/heads/x' } }
    const own = { pullRequestId: 2, status: 'completed', creationDate: '2026-01-01' }
    expect(pickAzurePull([fork, own])?.pullRequestId).toBe(2)
    expect(pickAzurePull([fork])).toBeNull()
  })

  it('skips a GitHub pull request from another repository', () => {
    const fork = { number: 1, state: 'OPEN', isCrossRepository: true }
    const own = { number: 2, state: 'MERGED', isCrossRepository: false }
    expect(pickGithubPull([fork, own])?.number).toBe(2)
    expect(pickGithubPull([fork])).toBeNull()
  })

  it('throws when GitHub answers without the repository', () => {
    expect(() =>
      githubPulls({ data: { repository: null }, errors: [{ message: 'Could not resolve' }] }, ['a'])
    ).toThrow('Could not resolve')
    expect(() => githubPulls({ message: 'Bad credentials' }, ['a'])).toThrow('Bad credentials')
  })

  it('keeps branch names that shadow Object.prototype as plain entries', () => {
    const result = githubPulls({ data: { repository: {} } }, ['constructor', '__proto__'])
    expect(Object.hasOwn(result, 'constructor')).toBe(true)
    expect(result.constructor).toBeNull()
    expect(Object.hasOwn(result, '__proto__')).toBe(true)
  })
})

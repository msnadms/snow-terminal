import {
  azureAuthoredItems,
  azureMembershipOf,
  azureRequiredGroups,
  azureRequiredReviewerIds,
  azureReviewItems,
  githubAuthoredItems,
  githubReviewItems,
  type AzureTeam
} from './reviewItems'
import type { ReviewItem, ReviewSourceError } from './reviewTypes'

const origin = 'https://dev.azure.com/contoso-mock'
const githubHost = 'github.mock'
const me = 'mock-me'
const rotateMs = 2 * 60_000

const identities: [string, string][] = [
  ['mock-team-web', 'Web'],
  ['mock-team-api', 'API'],
  ['mock-team-mobile', 'Mobile'],
  ['mock-group-reviewers', 'Code Reviewers'],
  ['mock-group-valid-users', 'Project Valid Users'],
  ['mock-group-dba', 'DBA']
]

function descriptorOf(id: string): string {
  return `Microsoft.TeamFoundation.Identity;S-1-9-${id}`
}

function mockGroups(): AzureTeam[] {
  const policy = (ids: string[]): Record<string, unknown> => ({
    isEnabled: true,
    type: { id: 'fd2167ab-b0be-447a-8ec8-39368250530e' },
    settings: { requiredReviewerIds: ids }
  })
  const required = azureRequiredReviewerIds({
    value: [
      policy(['mock-team-web', 'mock-team-api']),
      policy(['mock-group-reviewers', 'mock-group-valid-users', 'mock-group-dba'])
    ]
  })
  const memberOf = azureMembershipOf({
    value: [
      {
        id: me,
        memberOf: identities
          .map(([id]) => id)
          .filter((id) => id !== 'mock-group-dba')
          .map(descriptorOf)
      }
    ]
  })
  return azureRequiredGroups(
    {
      value: identities
        .filter(([id]) => required.includes(id))
        .map(([id, name]) => ({
          id,
          descriptor: descriptorOf(id),
          providerDisplayName: `[Commerce]\\${name}`,
          isContainer: true
        }))
    },
    memberOf
  )
}

function azurePull(
  id: number,
  title: string,
  reviewers: Record<string, unknown>[],
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    pullRequestId: id,
    status: 'active',
    title,
    isDraft: false,
    creationDate: new Date(Date.UTC(2026, 11, 14 - (id % 10))).toISOString(),
    createdBy: {
      id: `author-${id}`,
      displayName: ['Riley Chen', 'Ana Souza', 'Kai Patel'][id % 3]
    },
    repository: { name: id % 2 ? 'billing-api' : 'portal-web', project: { name: 'Commerce' } },
    lastMergeSourceCommit: { commitId: `ado${id}0000000000000000000000000000000000`.slice(0, 40) },
    reviewers,
    ...extra
  }
}

function azurePulls(now: number): Record<string, unknown>[] {
  const you = (vote: number): Record<string, unknown> => ({ id: me, displayName: 'You', vote })
  const team = (id: string, name: string, vote: number): Record<string, unknown> => ({
    id,
    displayName: `[Commerce]\\${name}`,
    isContainer: true,
    vote
  })
  return [
    azurePull(101, 'Add retry policy to invoice export', [you(0)]),
    azurePull(102, 'You already voted (never listed)', [you(10)]),
    azurePull(103, 'Checkout: move address form to new layout', [team('mock-team-web', 'Web', 0)]),
    azurePull(104, 'Group answered by someone else (never listed)', [
      team('mock-team-api', 'API', 5)
    ]),
    azurePull(105, 'You voted for the group (never listed)', [
      team('mock-team-web', 'Web', 0),
      { ...you(10), votedFor: [{ id: 'mock-team-web' }] }
    ]),
    azurePull(106, 'WIP: tax engine rewrite', [you(0), team('mock-team-api', 'API', 0)], {
      isDraft: true,
      lastMergeSourceCommit: { commitId: `rotating-${Math.floor(now / rotateMs)}` }
    }),
    azurePull(107, 'Retire the legacy invoice renderer (yours, waiting)', [you(0)], {
      createdBy: { id: me, displayName: 'You' }
    }),
    azurePull(108, 'Rotate the payments signing key', [
      { ...team('mock-group-reviewers', 'Code Reviewers', 0), isRequired: true }
    ]),
    azurePull(109, 'Everyone group request (never listed)', [
      team('mock-group-valid-users', 'Project Valid Users', 0)
    ]),
    azurePull(110, 'Team asked by hand, no policy (never listed)', [
      team('mock-team-mobile', 'Mobile', 0)
    ]),
    azurePull(111, 'Required group you are not in (never listed)', [
      { ...team('mock-group-dba', 'DBA', 0), isRequired: true }
    ]),
    azurePull(
      112,
      'Split the refunds service (yours, changes requested)',
      [{ id: 'author-1', displayName: 'Ana Souza', vote: -5 }],
      { createdBy: { id: me, displayName: 'You' } }
    ),
    azurePull(
      113,
      'Cache tax rates per region (yours, approved)',
      [{ ...team('mock-group-reviewers', 'Code Reviewers', 10), isRequired: true }],
      { createdBy: { id: me, displayName: 'You' } }
    )
  ]
}

function githubPull(
  number: number,
  title: string,
  checks: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    number,
    title,
    url: `https://${githubHost}/acme/storefront/pull/${number}`,
    isDraft: false,
    updatedAt: new Date(Date.UTC(2026, 11, 15, number % 24)).toISOString(),
    headRefOid: `gh${number}`,
    author: { login: ['octo-dev', 'mona', 'hubot'][number % 3] },
    repository: { nameWithOwner: 'acme/storefront' },
    reviewRequests: { nodes: [] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: checks } } }] },
    ...extra
  }
}

function githubBody(): unknown {
  const direct = githubPull(41, 'Lazy-load product images', 'SUCCESS')
  const team = githubPull(42, 'Upgrade to React 20', 'PENDING', {
    reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'Team', name: 'frontend' } }] }
  })
  const draft = githubPull(43, 'Experiment: edge-rendered search', 'FAILURE', { isDraft: true })
  const yours = { author: { login: 'you' } }
  const approved = githubPull(44, 'Add sitemap generation (yours, approved)', 'SUCCESS', {
    ...yours,
    reviewDecision: 'APPROVED'
  })
  const changes = githubPull(45, 'Rework cart totals (yours, changes requested)', 'FAILURE', {
    ...yours,
    reviewDecision: 'CHANGES_REQUESTED'
  })
  return {
    data: {
      direct: { nodes: [direct] },
      requested: { nodes: [direct, team, draft] },
      mine: { nodes: [approved, changes] }
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

export function mockPage(item: ReviewItem): string {
  const requests = item.requests
    .map((request) => (request.kind === 'you' ? 'you' : request.team))
    .join(', ')
  const rows: [string, string][] = [
    ['Author', item.author],
    ['Requested from', requests],
    ['Review status', item.verdict ?? 'n/a'],
    ['Draft', item.draft ? 'yes' : 'no'],
    ['Checks', item.checks ?? 'none'],
    ['Head', item.headSha]
  ]
  const html = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(item.title)}</title>
<body style="margin:0;padding:40px;font:14px system-ui,sans-serif;background:#1e1e2e;color:#cdd6f4">
<div style="color:#a6adc8">MOCK · ${escapeHtml(item.forge)} · ${escapeHtml(item.repo)} ${item.forge === 'azure' ? '!' : '#'}${item.number}</div>
<h1 style="font-weight:500">${escapeHtml(item.title)}</h1>
<table style="border-collapse:collapse">${rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 24px 4px 0;color:#a6adc8">${label}</td><td>${escapeHtml(value)}</td></tr>`
    )
    .join('')}</table>
<p style="margin-top:32px;color:#6c7086">Fixture from reviewMock.ts (SNOW_REVIEW_MOCK). The rotating draft gets a new head commit every two minutes.</p>
</body>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

export function mockReviews(now = Date.now()): {
  items: ReviewItem[]
  mine: ReviewItem[]
  errors: ReviewSourceError[]
} {
  const pulls = azurePulls(now)
  const github = githubBody()
  const withPage = (item: ReviewItem): ReviewItem => ({ ...item, url: mockPage(item) })
  const items = [
    ...azureReviewItems(origin, pulls, me, mockGroups()),
    ...githubReviewItems(github, githubHost)
  ].map(withPage)
  const mine = [
    ...azureAuthoredItems(origin, pulls, me),
    ...githubAuthoredItems(github, githubHost)
  ].map(withPage)
  return {
    items,
    mine,
    errors: [
      {
        source: 'github.example.com',
        error: 'Not signed in to GitHub',
        detail: 'Run gh auth login --hostname github.example.com.'
      }
    ]
  }
}

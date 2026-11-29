import { describe, expect, it } from 'vitest'
import { pullRequestTitle, pullRequestUnits } from '../../src/renderer/src/pullRequestText'
import type { PullRequestSummary } from '../../src/renderer/src/usePullRequests'

const base: PullRequestSummary = {
  id: 12,
  title: 'Add thing',
  url: 'https://github.com/o/r/pull/12',
  state: 'active',
  conflicts: false,
  review: 'pending',
  checks: [],
  threads: 0
}

describe('pullRequestUnits', () => {
  it('shows only the number for a quiet open pull request', () => {
    expect(pullRequestUnits(base, 'github').map((unit) => unit.text)).toEqual(['#12'])
    expect(pullRequestUnits(base, 'azure')[0].text).toBe('!12')
  })

  it('surfaces conflicts, review, failing checks and threads in that order', () => {
    const units = pullRequestUnits(
      {
        ...base,
        conflicts: true,
        review: 'waiting',
        checks: [
          { name: 'a', state: 'passed' },
          { name: 'b', state: 'failed' },
          { name: 'c', state: 'pending' }
        ],
        threads: 3
      },
      'github'
    )
    expect(units.map((unit) => [unit.kind, unit.tone, unit.text])).toEqual([
      ['pull', 'neutral', '#12'],
      ['conflicts', 'danger', 'conflicts'],
      ['review', 'danger', 'changes requested'],
      ['checks', 'danger', '1/3'],
      ['threads', 'warning', '3']
    ])
  })

  it('reports pending checks before passing ones and all-passing as a total', () => {
    const pending = pullRequestUnits(
      {
        ...base,
        checks: [
          { name: 'a', state: 'passed' },
          { name: 'b', state: 'pending' }
        ]
      },
      'github'
    )
    expect(pending[1]).toMatchObject({ tone: 'warning', text: '1/2' })
    const passed = pullRequestUnits({ ...base, checks: [{ name: 'a', state: 'passed' }] }, 'github')
    expect(passed[1]).toMatchObject({ tone: 'success', text: '1' })
  })

  it('collapses a merged or closed pull request to one unit', () => {
    const merged = pullRequestUnits(
      { ...base, state: 'completed', conflicts: true, threads: 2 },
      'github'
    )
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ tone: 'success', text: '#12 merged' })
    expect(pullRequestUnits({ ...base, state: 'abandoned' }, 'github')[0].tone).toBe('faint')
  })
})

describe('pullRequestTitle', () => {
  it('lists every check by name', () => {
    const title = pullRequestTitle(
      { ...base, checks: [{ name: 'CI', state: 'failed' }], threads: 1 },
      'github'
    )
    expect(title.split('\n')).toEqual([
      '#12 Add thing',
      'open',
      'review pending',
      'failed · CI',
      '1 unresolved thread',
      'Open the pull request'
    ])
  })
})

import { useEffect, useMemo, useState } from 'react'
import type { WorkflowRepo } from '@renderer/workflowText'

export type PullRequestStatus = Awaited<ReturnType<typeof window.api.pullRequests.status>>
export type PullRequestSummary = NonNullable<PullRequestStatus['pulls'][string]>

const pollMs = 60_000
const repoSeparator = '\0'
const branchSeparator = '\u0001'

export function pullRequestKey(repos: WorkflowRepo[]): string {
  return repos
    .filter((repo) => !repo.unreachable)
    .map((repo) => {
      const branches = repo.workflows
        .filter((entry) => entry.exists)
        .map((entry) => entry.branch)
        .sort()
      return [repo.repo, ...branches].join(branchSeparator)
    })
    .filter((part) => part.includes(branchSeparator))
    .join(repoSeparator)
}

function targetsOf(key: string): { repo: string; branches: string[] }[] {
  if (!key) return []
  return key.split(repoSeparator).map((part) => {
    const [repo, ...branches] = part.split(branchSeparator)
    return { repo, branches }
  })
}

export function usePullRequests(
  active: boolean,
  repos: WorkflowRepo[] | undefined
): Record<string, PullRequestStatus> {
  const key = pullRequestKey(repos ?? [])
  const [statuses, setStatuses] = useState<Record<string, PullRequestStatus>>({})

  useEffect(() => {
    const targets = targetsOf(key)
    if (!active || targets.length === 0) return

    let stopped = false
    let running = false
    const load = async (): Promise<void> => {
      if (running) return
      running = true
      try {
        const results = await Promise.all(
          targets.map(async ({ repo, branches }) => {
            const status = await window.api.pullRequests.status(repo, branches).catch(() => null)
            return [repo, status] as const
          })
        )
        if (stopped) return
        const next: Record<string, PullRequestStatus> = {}
        for (const [repo, status] of results) if (status?.supported) next[repo] = status
        setStatuses(next)
      } finally {
        running = false
      }
    }

    void load()
    const timer = setInterval(() => void load(), pollMs)
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [active, key])

  return useMemo(() => {
    const current: Record<string, PullRequestStatus> = {}
    for (const { repo } of targetsOf(key))
      if (Object.hasOwn(statuses, repo)) current[repo] = statuses[repo]
    return current
  }, [key, statuses])
}

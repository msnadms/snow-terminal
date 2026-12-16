import { useEffect, useState } from 'react'
import BlockedCommitDialog from './BlockedCommitDialog'
import BranchSelect from './BranchSelect'
import FailureDialog from './FailureDialog'
import WorkflowSelect from './WorkflowSelect'
import { type Failure } from '@renderer/format'
import { useGitAction } from '@renderer/useGitAction'
import { useKeybinds } from '@renderer/keybinds'
import { useLatestRun } from '@renderer/useLatestRun'
import type { AgentSession } from '@renderer/useAgents'

interface ActionBarProps {
  cwd?: string
  repoName?: string
  repoCount?: number
  onSwitchRepo?: () => void
  frozen: boolean
  onFreeze: (frozen: boolean) => void
  onOpenPullRequest: (cwd: string | undefined, result: GitPullRequest) => void
  onOpenWorktree?: (cwd: string, repo?: string, setup?: string) => void
  onCloseWorktree?: (cwd: string) => void
  onManageWorkflows?: () => void
  agentSessions: AgentSession[]
  keybinds: Record<string, string>
}

type GitStatus = Awaited<ReturnType<typeof window.api.git.status>>
type GitCommit = Awaited<ReturnType<typeof window.api.git.commit>>
type CommitIgnored = NonNullable<Parameters<typeof window.api.git.commit>[2]>
type GitUndo = Awaited<ReturnType<typeof window.api.git.undoCommit>>
type GitPullRequest = Awaited<ReturnType<typeof window.api.git.openPullRequest>>
type GitCommitMessage = Awaited<ReturnType<typeof window.api.git.generateCommitMessage>>

const glyphs = {
  add: '',
  commit: '',
  generate: '',
  syncDefault: '󱓎',
  update: '',
  undo: '',
  fetch: '',
  pullRequest: '',
  freeze: ''
}

interface SyncFace {
  glyph?: string
  text?: string
  title: string
}

function focusFirstTerminal(): void {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>('.terminal-host'))
  const active = hosts.find((h) => h.style.display !== 'none')
  active?.querySelector<HTMLElement>('.terminal-main .xterm-helper-textarea')?.focus()
}

function syncFaceOf(tracking: string | null, ahead: number, behind: number): SyncFace {
  if (!tracking) return { text: '↑', title: 'Publish this branch' }
  if (ahead > 0 && behind > 0) return { text: '↕', title: `Diverged from ${tracking}` }
  if (ahead > 0) {
    return {
      text: `↑${ahead}`,
      title: `Push ${ahead} commit${ahead === 1 ? '' : 's'} to ${tracking}`
    }
  }
  if (behind > 0) {
    return {
      text: `↓${behind}`,
      title: `Pull ${behind} commit${behind === 1 ? '' : 's'} from ${tracking} (fast-forward)`
    }
  }
  return { glyph: glyphs.fetch, title: `Fetch from ${tracking}` }
}

function ActionBar({
  cwd,
  repoName,
  repoCount = 0,
  onSwitchRepo,
  frozen,
  onFreeze,
  onOpenPullRequest,
  onOpenWorktree,
  onCloseWorktree,
  onManageWorkflows,
  agentSessions,
  keybinds
}: ActionBarProps): React.JSX.Element {
  const [isRepo, setIsRepo] = useState(false)
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [defaultName, setDefaultName] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [raised, setRaised] = useState<{ cwd?: string; failure: Failure } | null>(null)
  const [blocked, setBlocked] = useState<{ cwd?: string; paths: string[] } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const latestRun = useLatestRun()

  const message = drafts[cwd ?? ''] ?? ''
  const failure = raised && raised.cwd === cwd ? raised.failure : null
  const blockedPaths = blocked && blocked.cwd === cwd ? blocked.paths : null

  const setMessage = (next: string): void => setDrafts((prev) => ({ ...prev, [cwd ?? '']: next }))
  const setFailure = (next: Failure | null): void => setRaised(next ? { cwd, failure: next } : null)

  const bump = (): void => setRefreshKey((key) => key + 1)
  const refresh = { onFailure: setFailure, onSettled: bump }
  const commit = useGitAction<GitCommit>({ onSettled: bump })
  const generate = useGitAction<GitCommitMessage>({ onFailure: setFailure })
  const syncDefault = useGitAction(refresh)
  const update = useGitAction(refresh)
  const sync = useGitAction(refresh)
  const undo = useGitAction<GitUndo>(refresh)
  const pullRequest = useGitAction<GitPullRequest>({ onFailure: setFailure })
  const actions = [commit, generate, syncDefault, update, sync, undo, pullRequest]

  useEffect(() => {
    if (!frozen || !cwd) return
    window.api.git.watch(cwd)
    return () => {
      window.api.git.unwatch(cwd)
    }
  }, [frozen, cwd])

  useEffect(() => {
    const check = async (): Promise<void> => {
      const isCurrent = latestRun()
      const repo = cwd ? await window.api.git.isRepo(cwd) : false
      if (!isCurrent()) return
      setIsRepo(repo)
      if (!repo) {
        setStatus(null)
        setDefaultName(null)
        return
      }
      try {
        const [gitStatus, name] = await Promise.all([
          window.api.git.status(cwd),
          window.api.git.defaultBranch(cwd)
        ])
        if (!isCurrent()) return
        setStatus(gitStatus)
        setDefaultName(name)
      } catch {
        if (!isCurrent()) return
        setStatus(null)
        setDefaultName(null)
      }
    }

    check()
    const offChanged = window.api.git.onChanged(() => check())
    const offIgnore = window.api.snowignore.onChanged(() => check())

    return () => {
      offChanged()
      offIgnore()
    }
  }, [cwd, refreshKey, latestRun])

  const current = status?.current ?? null
  const tracking = status?.tracking ?? null
  const ahead = status?.ahead ?? 0
  const behind = status?.behind ?? 0
  const stagedCount = status?.stagedCount ?? 0
  const ready = stagedCount > 0 || (status?.stageable ?? 0) > 0
  const ignoreError = status?.ignoreError ?? null
  const onDefault = defaultName !== null && current === defaultName

  const busy = actions.some((action) => action.pending)

  const canSubmit = ready && !busy && message.trim() !== ''
  const canGenerate = ready && !busy
  const canSyncDefault = isRepo && !busy
  const canUpdate = isRepo && !busy && !onDefault
  const canSync = isRepo && !busy && current !== null
  const showUndo = isRepo && current !== null && (ahead > 0 || !tracking)
  const showPullRequest = isRepo && current !== null && tracking !== null && current !== defaultName

  const submit = async (ignored: CommitIgnored = 'block'): Promise<void> => {
    if (!canSubmit) return
    setBlocked(null)
    const result = await commit.run(() => window.api.git.commit(cwd, message.trim(), ignored))
    if (result?.ok) setMessage('')
    else if (result?.blocked?.length) setBlocked({ cwd, paths: result.blocked })
  }

  const runGenerate = async (): Promise<boolean> => {
    const result = await generate.run(() => window.api.git.generateCommitMessage(cwd))
    if (!result?.ok || !result.message) return false
    setMessage(result.message)
    return true
  }

  const runAiCommit = async (): Promise<void> => {
    if (!(await runGenerate())) return
    requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>('.actionbar-input')?.focus()
    })
  }

  const runUndo = async (): Promise<void> => {
    const result = await undo.run(() => window.api.git.undoCommit(cwd))
    if (!result?.ok) return
    setMessage(result.subject ?? '')
    if (result.body) {
      setFailure({ title: 'Commit undone - its body was not restored', detail: result.body })
    }
  }

  const runPullRequest = async (): Promise<void> => {
    const result = await pullRequest.run(() => window.api.git.openPullRequest(cwd))
    if (result?.ok && result.url) onOpenPullRequest(cwd, result)
  }

  const runSync = (): void => {
    sync.run(() => window.api.git.sync(cwd))
  }

  useKeybinds(keybinds, {
    aiCommit: canGenerate ? runAiCommit : undefined,
    pushRemote: canSync && (ahead > 0 || !tracking) ? runSync : undefined
  })

  const face = syncFaceOf(tracking, ahead, behind)
  const commitTitle =
    stagedCount > 0
      ? `Commit ${stagedCount} staged file${stagedCount === 1 ? '' : 's'}`
      : 'Add, Commit'
  const commitGlyph = stagedCount > 0 ? glyphs.commit : `${glyphs.add} ${glyphs.commit}`

  const onBarClick = (e: React.MouseEvent): void => {
    const button = (e.target as HTMLElement).closest('.actionbar-button')
    if (button && !button.classList.contains('actionbar-freeze')) focusFirstTerminal()
  }

  return (
    <div className="actionbar" onClick={onBarClick}>
      <button
        className={`actionbar-button actionbar-generate${generate.className}`}
        disabled={!canGenerate}
        onClick={runGenerate}
        title={generate.error || 'Generate a commit message from the staged diff with Claude'}
      >
        <div className="nerd-glyph">{glyphs.generate}</div>
      </button>
      <input
        className="actionbar-input"
        placeholder="Commit message"
        title={ignoreError ?? undefined}
        value={message}
        disabled={!ready || busy}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            submit()
            focusFirstTerminal()
          }
        }}
      />
      <button
        className={`actionbar-button${commit.className}`}
        disabled={!canSubmit}
        onClick={() => submit()}
        title={commit.error || ignoreError || commitTitle}
      >
        <div className="nerd-glyph">{commitGlyph}</div>
      </button>
      {showUndo && (
        <button
          className={`actionbar-button${undo.className}`}
          disabled={busy}
          onClick={runUndo}
          title={undo.error || 'Undo last commit - its changes stay in the worktree'}
        >
          <div className="nerd-glyph">{glyphs.undo}</div>
        </button>
      )}
      <div className="actionbar-divider" />
      <button
        className={`actionbar-button${syncDefault.className}`}
        disabled={!canSyncDefault}
        onClick={() => syncDefault.run(() => window.api.git.syncDefault(cwd))}
        title={
          syncDefault.error ||
          (onDefault
            ? 'Fast-forward the default branch from its remote'
            : "Fetch and check out the remote's default branch")
        }
      >
        <div className="nerd-glyph">{glyphs.syncDefault}</div>
      </button>
      <button
        className={`actionbar-button${update.className}`}
        disabled={!canUpdate}
        onClick={() => update.run(() => window.api.git.updateFromDefault(cwd))}
        title={
          update.error ||
          (onDefault
            ? 'Already on the default branch'
            : "Merge the remote's default branch into the current branch")
        }
      >
        <div className="nerd-glyph">{glyphs.update}</div>
      </button>
      <div className="actionbar-divider" />
      <button
        className={`actionbar-button${sync.className}`}
        disabled={!canSync}
        onClick={runSync}
        title={sync.error || face.title}
      >
        {face.glyph ? (
          <div className="nerd-glyph">{face.glyph}</div>
        ) : (
          <div className="actionbar-count">{face.text}</div>
        )}
      </button>
      {showPullRequest && (
        <button
          className={`actionbar-button${pullRequest.className}`}
          disabled={busy}
          onClick={runPullRequest}
          title={pullRequest.error || 'Open a pull request'}
        >
          <div className="nerd-glyph">{glyphs.pullRequest}</div>
        </button>
      )}
      <div className="actionbar-right">
        {repoName && (
          <div className="actionbar-repo">
            <span className="actionbar-repo-name" title={cwd}>
              {repoName}
            </span>
            {repoCount > 1 && (
              <button
                className="actionbar-repo-switch"
                onClick={onSwitchRepo}
                title="Switch the action bar to the next repo in the split"
              >
                ⇄
              </button>
            )}
          </div>
        )}
        <WorkflowSelect
          key={`workflow-${cwd ?? 'none'}`}
          cwd={cwd}
          onOpenWorktree={onOpenWorktree}
          onCloseWorktree={onCloseWorktree}
          onManage={onManageWorkflows}
          agentSessions={agentSessions}
        />
        <BranchSelect key={cwd ?? 'none'} cwd={cwd} />
        <button
          className={`actionbar-button actionbar-freeze${frozen ? ' actionbar-freeze-on' : ''}`}
          aria-pressed={frozen}
          onClick={() => onFreeze(!frozen)}
          title={
            frozen
              ? 'Git view frozen - click to follow the active tab again'
              : 'Freeze the git view on the current directory'
          }
        >
          <div className="nerd-glyph">{glyphs.freeze}</div>
        </button>
      </div>
      {failure && <FailureDialog failure={failure} onDismiss={() => setFailure(null)} />}
      {blockedPaths && (
        <BlockedCommitDialog
          paths={blockedPaths}
          onCancel={() => setBlocked(null)}
          onUnstage={() => submit('unstage')}
          onInclude={() => submit('include')}
        />
      )}
    </div>
  )
}

export default ActionBar

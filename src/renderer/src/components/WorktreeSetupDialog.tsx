import { useEffect, useId, useRef, useState } from 'react'
import GitDialog from './GitDialog'

interface WorktreeSetupDialogProps {
  cwd: string
  presetName: string
  onDismiss: () => void
}

interface RepoChoice {
  root: string
  name: string
}

type Load =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'failed'; error: string }
  | { state: 'ready'; repos: RepoChoice[] }

function repoName(root: string): string {
  const parts = root.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] ?? root
}

function WorktreeSetupDialog({
  cwd,
  presetName,
  onDismiss
}: WorktreeSetupDialogProps): React.JSX.Element {
  const formId = useId()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [repo, setRepo] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [copy, setCopy] = useState('')
  const [run, setRun] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const runRef = useRef<HTMLInputElement>(null)
  const focused = useRef(false)

  useEffect(() => {
    let live = true
    window.api.git
      .discover(cwd)
      .then((found) => {
        if (!live) return
        const repos: RepoChoice[] = []
        for (const entry of found) {
          if (repos.some((choice) => choice.root === entry.common)) continue
          repos.push({ root: entry.common, name: repoName(entry.common) })
        }
        setLoad(repos.length ? { state: 'ready', repos } : { state: 'none' })
        setRepo(repos[0]?.root ?? null)
      })
      .catch((err: unknown) => {
        if (!live) return
        setLoad({ state: 'failed', error: err instanceof Error ? err.message : String(err) })
      })
    return () => {
      live = false
    }
  }, [cwd])

  useEffect(() => {
    if (!repo) return
    let live = true
    window.api.worktreeSetup
      .get(repo)
      .then((current) => {
        if (!live) return
        if (current?.error) {
          setProblem(`Could not read .snowconfig:\n${current.error}`)
          return
        }
        const rejected = current?.rejected ?? []
        setCopy((current?.setup?.copy ?? []).concat(rejected).join('\n'))
        setRun(current?.setup?.run ?? '')
        setProblem(
          rejected.length
            ? `These patterns in .snowconfig are refused (absolute, "..", or pathspec magic) and will be dropped on save:\n${rejected.join('\n')}`
            : null
        )
        setLoaded(repo)
        if (focused.current) return
        focused.current = true
        requestAnimationFrame(() => runRef.current?.focus())
      })
      .catch((err: unknown) => {
        if (!live) return
        setProblem(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [repo])

  const chooseRepo = (next: string): void => {
    if (next === repo) return
    setLoaded(null)
    setCopy('')
    setRun('')
    setProblem(null)
    setRepo(next)
  }

  const ready = !!repo && loaded === repo

  const save = async (e?: React.FormEvent): Promise<void> => {
    e?.preventDefault()
    if (!repo || !ready || saving) return
    setSaving(true)
    try {
      const result = await window.api.worktreeSetup.set(repo, {
        copy: copy.split(/\r?\n/),
        run
      })
      if (result.error) {
        setProblem(result.error)
        return
      }
      if (result.rejected.length) {
        setCopy((result.setup?.copy ?? []).concat(result.rejected).join('\n'))
        setProblem(
          `Saved, but these patterns were skipped (absolute, "..", or pathspec magic):\n${result.rejected.join('\n')}`
        )
        return
      }
      onDismiss()
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const repos = load.state === 'ready' ? load.repos : []

  const body =
    load.state === 'loading' ? (
      <div className="setup-dialog-note">Looking for repositories…</div>
    ) : load.state === 'failed' ? (
      <pre className="git-dialog-detail">{`Could not look for repositories:\n${load.error}`}</pre>
    ) : load.state === 'none' ? (
      <div className="setup-dialog-note">
        {`“${presetName}” is not inside a git repository, and none of its folders is one.`}
      </div>
    ) : (
      <form id={formId} className="setup-dialog-form" onSubmit={save}>
        {repos.length > 1 ? (
          <label className="setup-dialog-field">
            <span className="setup-dialog-label">Repository</span>
            <select
              className="setup-dialog-input"
              value={repo ?? ''}
              onChange={(e) => chooseRepo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.stopPropagation()
              }}
            >
              {repos.map((choice) => (
                <option key={choice.root} value={choice.root}>
                  {choice.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="setup-dialog-repo" title={repo ?? undefined}>
            {repo}
          </div>
        )}
        <label className="setup-dialog-field">
          <span className="setup-dialog-label">Copy from the main checkout</span>
          <textarea
            className="setup-dialog-input setup-dialog-copy"
            placeholder={'.env*\n**/.env.local'}
            spellCheck={false}
            value={copy}
            onChange={(e) => setCopy(e.target.value)}
          />
        </label>
        <label className="setup-dialog-field">
          <span className="setup-dialog-label">Run in the new workspace’s shell</span>
          <input
            ref={runRef}
            className="setup-dialog-input"
            placeholder="npm install"
            spellCheck={false}
            value={run}
            onChange={(e) => setRun(e.target.value)}
          />
        </label>
        {problem && <pre className="git-dialog-detail">{problem}</pre>}
      </form>
    )

  return (
    <GitDialog title="Workspace setup" body={body} onDismiss={onDismiss}>
      {load.state === 'ready' && (
        <button
          className="git-dialog-button"
          type="submit"
          form={formId}
          disabled={saving || !ready}
        >
          Save
        </button>
      )}
      <button className="git-dialog-button" onClick={onDismiss}>
        {load.state === 'ready' ? 'Cancel' : 'Close'}
      </button>
    </GitDialog>
  )
}

export default WorktreeSetupDialog

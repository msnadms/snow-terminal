import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DiscardDialog from './DiscardDialog'
import FailureDialog from './FailureDialog'
import { failureOfError, shortHash, type Failure } from '../format'
import { extendSelection, headOf, selectionRange, type RangeSelection } from '../gitRange'
import { useCaptureKeydown } from '../keybinds'
import { useGitAction } from '../useGitAction'
import { fallbackLanes, useGitColors } from '../useGitColors'
import { useLatestRun } from '../useLatestRun'

type GitLog = Awaited<ReturnType<typeof window.api.git.log>>
type GitStatus = Awaited<ReturnType<typeof window.api.git.status>>
type GitCommit = GitLog['commits'][number]
type GitStatusFile = GitStatus['files'][number]
export type GitRepo = Awaited<ReturnType<typeof window.api.git.discover>>[number]

const TIGHT = 'git-header-tight'

const ROW = 30
const LANE = 16
const PADX = 12
const DOT = 4
const LOG_COMMITS = 200

function laneColor(lanes: string[], col: number): string {
  return lanes[col % lanes.length]
}

const NODE_WAVE_SECONDS = 6

function nodePhase(row: number, total: number): number {
  return total > 1 ? row / (total - 1) : 0
}

function laneX(col: number): number {
  return PADX + col * LANE + LANE / 2
}

function rowY(row: number): number {
  return row * ROW + ROW / 2
}

interface Edge {
  path: string
  color: string
}

function edgePath(fromCol: number, fromRow: number, toCol: number, toRow: number): string {
  const xf = laneX(fromCol)
  const yf = rowY(fromRow)
  const xt = laneX(toCol)
  const yt = rowY(toRow)
  if (fromCol === toCol) return `M ${xf} ${yf} L ${xt} ${yt}`
  const bendY = Math.min(yf + ROW, yt)
  const mid = (yf + bendY) / 2
  const curve = `M ${xf} ${yf} C ${xf} ${mid}, ${xt} ${mid}, ${xt} ${bendY}`
  return bendY < yt ? `${curve} L ${xt} ${yt}` : curve
}

function buildEdges(commits: GitCommit[], lanes: string[]): Edge[] {
  const byHash = new Map(commits.map((c) => [c.hash, c]))
  const edges: Edge[] = []
  for (const commit of commits) {
    for (const parentHash of commit.parents) {
      const parent = byHash.get(parentHash)
      if (!parent || parent.row <= commit.row) continue
      edges.push({
        path: edgePath(commit.col, commit.row, parent.col, parent.row),
        color: laneColor(lanes, parent.col)
      })
    }
  }
  return edges
}

const conflictCodes = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

const codeLabels: Record<string, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type changed',
  U: 'unmerged'
}

const categoryClasses = ['git-file-conflict', 'git-file-staged', '', 'git-file-untracked']

const fileGlyphs = {
  stage: '',
  unstage: '󱟃',
  revert: '󰕍'
}

function isStaged(file: GitStatusFile): boolean {
  return file.index !== ' ' && file.index !== '?' && file.index !== '!'
}

function fileCategory(file: GitStatusFile): number {
  if (conflictCodes.has(`${file.index}${file.working_dir}`)) return 0
  if (file.index === '?') return 3
  return file.working_dir.trim() ? 2 : 1
}

function groupFiles(files: GitStatusFile[]): GitStatusFile[][] {
  const groups: GitStatusFile[][] = [[], [], [], []]
  for (const file of files) groups[fileCategory(file)].push(file)
  return groups.filter((group) => group.length > 0)
}

function fileCode(file: GitStatusFile): string {
  if (conflictCodes.has(`${file.index}${file.working_dir}`)) return 'U'
  if (file.index === '?') return '?'
  return file.working_dir.trim() || file.index.trim() || '·'
}

function fileMissing(file: GitStatusFile): boolean {
  return fileCode(file) === 'D'
}

function fileClass(file: GitStatusFile): string {
  const classes = ['git-file', categoryClasses[fileCategory(file)]].filter(Boolean)
  if (file.ignored) classes.push('git-file-ignored')
  if (fileMissing(file)) classes.push('git-file-missing')
  return classes.join(' ')
}

function baseName(filePath: string): string {
  const cut = filePath.replace(/\/+$/, '').lastIndexOf('/')
  return cut === -1 ? filePath : filePath.slice(cut + 1)
}

function pathSuffix(parts: string[], depth: number): string {
  return parts.slice(Math.max(0, parts.length - depth)).join('/')
}

function fileLabels(paths: string[]): Map<string, string> {
  const parts = new Map(paths.map((p) => [p, p.split('/').filter(Boolean)]))
  const labels = new Map<string, string>()
  for (const filePath of paths) {
    const own = parts.get(filePath) ?? []
    let depth = 1
    while (
      depth < own.length &&
      paths.some(
        (other) =>
          other !== filePath && pathSuffix(parts.get(other) ?? [], depth) === pathSuffix(own, depth)
      )
    )
      depth++
    labels.set(filePath, pathSuffix(own, depth))
  }
  return labels
}

function statusLabel(file: GitStatusFile): string {
  const suffix = file.ignored ? ' - skipped by .snowignore' : ''
  if (conflictCodes.has(`${file.index}${file.working_dir}`)) return `conflicted${suffix}`
  if (file.index === '?') return `untracked${suffix}`
  const parts: string[] = []
  if (file.index.trim()) parts.push(`${codeLabels[file.index] ?? file.index} in index`)
  if (file.working_dir.trim())
    parts.push(`${codeLabels[file.working_dir] ?? file.working_dir} in worktree`)
  return `${parts.join(', ')}${suffix}`
}

function fileTitle(file: GitStatusFile): string {
  const path = file.from ? `${file.from} → ${file.path}` : file.path
  return `${path}\n${statusLabel(file)}`
}

interface Tip {
  commit: GitCommit
  x: number
  y: number
}

type OpenCommit = (cwd: string, hash: string) => void
type OpenDiff = (cwd: string, branch: string, file?: string) => void
type OpenRange = (cwd: string, base: string | null, head: string) => void

interface RepoSectionProps {
  repo: GitRepo
  hidden: boolean
  multi: boolean
  lanes: string[]
  gradients: boolean
  onOpenCommit?: OpenCommit
  onOpenCommitSplit?: OpenCommit
  onOpenDiff?: OpenDiff
  onOpenDiffSplit?: (cwd: string) => void
  onOpenRange?: OpenRange
}

function RepoSection({
  repo,
  hidden,
  multi,
  lanes,
  gradients,
  onOpenCommit,
  onOpenCommitSplit,
  onOpenDiff,
  onOpenDiffSplit,
  onOpenRange
}: RepoSectionProps): React.JSX.Element {
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [log, setLog] = useState<GitLog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [expanded, setExpanded] = useState(true)
  const [showFiles, setShowFiles] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [discarding, setDiscarding] = useState<GitStatusFile | null>(null)
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null)
  const [selection, setSelection] = useState<RangeSelection | null>(null)
  const nameRef = useRef<HTMLSpanElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const selectionRef = useRef(selection)
  const selectionSeq = useRef(0)
  const followedHead = useRef<string | null>(null)
  const pendingPick = useRef(false)
  const fileAction = useGitAction({ onFailure: setFailure })
  const latestRun = useLatestRun()
  const cwd = repo.path
  const open = !multi || expanded

  useEffect(() => {
    const load = async (): Promise<void> => {
      const isCurrent = latestRun()
      try {
        const [s, l] = await Promise.all([
          window.api.git.status(cwd),
          window.api.git.log(cwd, LOG_COMMITS)
        ])
        if (!isCurrent()) return
        setStatus(s)
        setLog(l)
        setError(null)
      } catch {
        if (!isCurrent()) return
        setError('Not a git repository')
        setStatus(null)
        setLog(null)
      }
    }

    load()
    window.api.git.watch(cwd)
    const offChanged = window.api.git.onChanged((changedCwd) => {
      if (changedCwd === cwd) load()
    })
    const offSnowignore = window.api.snowignore.onChanged(() => load())

    return () => {
      offChanged()
      offSnowignore()
      window.api.git.unwatch(cwd)
    }
  }, [cwd, latestRun])

  const fitHeader = useCallback((): void => {
    const name = nameRef.current
    if (!headerEl || !name) return
    headerEl.classList.remove(TIGHT)
    if (name.scrollWidth > name.clientWidth) headerEl.classList.add(TIGHT)
  }, [headerEl])

  useLayoutEffect(fitHeader, [fitHeader, multi, repo.name, status])

  useEffect(() => {
    if (!headerEl) return
    const observer = new ResizeObserver(fitHeader)
    observer.observe(headerEl)
    return () => observer.disconnect()
  }, [headerEl, fitHeader])

  useEffect(() => {
    selectionRef.current = selection
  })

  const chooseSelection = useCallback((next: RangeSelection | null): void => {
    selectionSeq.current++
    setSelection(next)
  }, [])

  const branch = status?.current ?? null
  const branchRef = useRef(branch)
  const logRef = useRef(log)

  useEffect(() => {
    branchRef.current = branch
    logRef.current = log
  })

  const selectBranch = useCallback(
    async (quiet: boolean): Promise<void> => {
      const seq = ++selectionSeq.current
      if (!quiet) followedHead.current = null
      try {
        const found = await window.api.git.branchBase(cwd)
        if (seq !== selectionSeq.current) return
        if (quiet && selectionRef.current?.kind !== 'branch') return
        const branch = branchRef.current
        if (!found || found.base === found.head) {
          if (quiet) chooseSelection(null)
          else
            setFailure({
              title: 'Nothing to select',
              detail: found
                ? `${branch ?? 'HEAD'} has no commits that are not on the default branch.`
                : `${branch ?? 'HEAD'} has no commits yet.`
            })
          return
        }
        const { base, head } = found
        if (!logRef.current?.commits.some((c) => c.hash === head)) {
          if (!quiet) onOpenRange?.(cwd, base, head)
          return
        }
        if (!quiet) {
          setShowFiles(false)
          setExpanded(true)
        }
        chooseSelection({ kind: 'branch', branch, base, head })
      } catch (error) {
        if (seq !== selectionSeq.current) return
        if (quiet) chooseSelection(null)
        else setFailure(failureOfError(error))
      }
    },
    [cwd, onOpenRange, chooseSelection]
  )

  useEffect(() => {
    if (!status || !log || !pendingPick.current) return
    pendingPick.current = false
    selectBranch(false)
  }, [status, log, selectBranch])

  const head = useMemo(() => headOf(log?.commits ?? []), [log])

  useEffect(() => {
    if (selection?.kind !== 'branch' || selection.branch !== branch || !head) return
    if (head === selection.head) {
      followedHead.current = null
      return
    }
    if (followedHead.current === head) return
    followedHead.current = head
    selectBranch(true)
  }, [head, branch, selection, selectBranch])

  const edges = useMemo(() => (log ? buildEdges(log.commits, lanes) : []), [log, lanes])
  const labels = useMemo(() => fileLabels((status?.files ?? []).map((f) => f.path)), [status])
  const switched = selection?.kind === 'branch' && status !== null && selection.branch !== branch
  const following =
    selection?.kind === 'branch' && !switched && head !== null && head !== selection.head
  const range = useMemo(() => selectionRange(log?.commits ?? [], selection), [log, selection])
  if (selection && log && (switched || (!range && !following))) setSelection(null)

  useCaptureKeydown((event) => {
    if (hidden || !selection || event.key !== 'Escape' || event.defaultPrevented) return false
    const focused = document.activeElement
    if (!focused || !rootRef.current?.contains(focused)) return false
    if (focused.closest('.git-dialog, input, textarea')) return false
    chooseSelection(null)
    event.preventDefault()
    event.stopPropagation()
    return true
  })

  if (error) {
    return <div className="git-empty">{error}</div>
  }

  const changed = status?.stageable ?? 0
  const snowignored = (status?.changed ?? 0) - changed
  const files = status?.files ?? []
  const groups = groupFiles(files)

  const toggleFiles = (event: React.MouseEvent): void => {
    event.stopPropagation()
    setTip(null)
    if (!open) {
      setExpanded(true)
      setShowFiles(true)
      return
    }
    setShowFiles((v) => !v)
  }

  const toggleTitle = showFiles ? 'Click to show the branch tree' : 'Click to list changed files'

  const linkText = multi ? repo.name : branch
  const linkClass = multi ? 'git-repo-name' : 'git-branch'
  const diffTitle = `${branch ?? 'HEAD'}\nClick to view uncommitted changes${
    onOpenDiffSplit ? '\nRight-click to open in a split' : ''
  }${onOpenRange ? "\nShift+click to select this branch's commits" : ''}`

  const openWorkingDiff = (event: React.MouseEvent): void => {
    event.stopPropagation()
    setTip(null)
    if (event.shiftKey && onOpenRange) {
      rootRef.current?.focus({ preventScroll: true })
      if (status && log) selectBranch(false)
      else pendingPick.current = true
      return
    }
    onOpenDiff?.(cwd, branch ?? 'HEAD')
  }

  const pickCommit = (hash: string): void => {
    setTip(null)
    rootRef.current?.focus({ preventScroll: true })
    chooseSelection(extendSelection(selection, hash))
  }

  const reviewRange = (): void => {
    if (!range?.linear || !onOpenRange) return
    onOpenRange(cwd, range.base, range.head)
    chooseSelection(null)
  }

  const openWorkingDiffSplit = (event: React.MouseEvent): void => {
    if (!onOpenDiffSplit) return
    event.preventDefault()
    event.stopPropagation()
    setTip(null)
    onOpenDiffSplit(cwd)
  }

  const openFile = (file: GitStatusFile): void => {
    setTip(null)
    onOpenDiff?.(cwd, branch ?? 'HEAD', file.path)
  }

  const setStaged = (file: GitStatusFile): void => {
    setTip(null)
    fileAction.run(() =>
      isStaged(file)
        ? window.api.git.unstageFile(cwd, file.path, file.from)
        : window.api.git.stageFile(cwd, file.path, file.from)
    )
  }

  const discard = (file: GitStatusFile): void => {
    setDiscarding(null)
    fileAction.run(() => window.api.git.revertFile(cwd, file.path, file.from))
  }

  const commits = log?.commits ?? []
  const graphWidth = PADX + (log?.laneCount ?? 1) * LANE
  const graphHeight = commits.length * ROW

  const header = (
    <>
      {multi && <span className={open ? 'git-caret git-caret-open' : 'git-caret'}>▸</span>}
      {linkText ? (
        <span
          ref={nameRef}
          className={`${linkClass} git-header-link`}
          title={diffTitle}
          onMouseDown={(ev) => {
            if (ev.shiftKey) ev.preventDefault()
          }}
          onClick={openWorkingDiff}
          onContextMenu={openWorkingDiffSplit}
        >
          {linkText}
        </span>
      ) : (
        <span className="git-branch">-</span>
      )}
      {status && (status.ahead > 0 || status.behind > 0) && (
        <span className="git-track">
          {status.ahead > 0 && `↑${status.ahead}`}
          {status.behind > 0 && `↓${status.behind}`}
        </span>
      )}
      {changed > 0 && (
        <span
          className={showFiles ? 'git-dirty git-dirty-open' : 'git-dirty'}
          title={`${changed} changed\n${toggleTitle}`}
          onClick={toggleFiles}
        >
          {changed}
          <span className="git-count-label"> changed</span>
        </span>
      )}
      {snowignored > 0 && (
        <span
          className={showFiles ? 'git-snowignored git-dirty-open' : 'git-snowignored'}
          title={`${snowignored} ignored\n${toggleTitle}`}
          onClick={toggleFiles}
        >
          {snowignored}
          <span className="git-count-label"> ignored</span>
        </span>
      )}
    </>
  )

  return (
    <div ref={rootRef} tabIndex={-1} className={open ? 'git-repo git-repo-open' : 'git-repo'}>
      {multi ? (
        <button
          ref={setHeaderEl}
          type="button"
          className="git-header git-header-toggle"
          aria-expanded={expanded}
          onClick={() => {
            setTip(null)
            setExpanded((v) => !v)
          }}
        >
          {header}
        </button>
      ) : (
        <div ref={setHeaderEl} className="git-header">
          {header}
        </div>
      )}

      {open && showFiles && files.length > 0 && (
        <div className="git-files">
          {groups.map((group) => (
            <div key={group[0].path} className="git-file-group">
              {group.map((file) => {
                const name = baseName(file.path)
                const label = labels.get(file.path) ?? name
                const dir = label.slice(0, label.length - name.length)
                const staged = isStaged(file)
                return (
                  <div key={file.path} className="git-file-row">
                    <button
                      type="button"
                      className={fileClass(file)}
                      title={fileTitle(file)}
                      onClick={() => openFile(file)}
                    >
                      <span className="git-file-code">{fileCode(file)}</span>
                      <span className="git-file-path">
                        {file.from && (
                          <span className="git-file-from">{baseName(file.from)} → </span>
                        )}
                        {dir && <span className="git-file-dir">{dir}</span>}
                        {name}
                      </span>
                    </button>
                    <span className="git-file-actions">
                      <button
                        type="button"
                        className={`git-file-icon${staged ? ' git-file-icon-on' : ''}`}
                        disabled={fileAction.pending}
                        title={
                          staged
                            ? 'Unstage this file - leave its changes in the worktree'
                            : 'Stage this file'
                        }
                        onClick={() => setStaged(file)}
                      >
                        {staged ? fileGlyphs.unstage : fileGlyphs.stage}
                      </button>
                      <button
                        type="button"
                        className="git-file-icon git-file-icon-danger"
                        disabled={fileAction.pending}
                        title="Discard this file's changes"
                        onClick={() => {
                          setTip(null)
                          setDiscarding(file)
                        }}
                      >
                        {fileGlyphs.revert}
                      </button>
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {open && !(showFiles && files.length > 0) && (
        <div className="git-log">
          <div
            className={gradients ? 'git-graph' : 'git-graph git-graph-flat'}
            style={{ height: graphHeight }}
          >
            <svg
              className="git-graph-svg"
              width={graphWidth}
              height={graphHeight}
              style={{ width: graphWidth, height: graphHeight }}
            >
              {edges.map((e, i) => (
                <path
                  key={i}
                  className="git-edge"
                  d={e.path}
                  stroke={e.color}
                  strokeWidth={1.5}
                  fill="none"
                />
              ))}
            </svg>

            {commits.map((c) => (
              <div
                key={c.hash}
                className={range?.included.has(c.hash) ? 'git-row git-row-selected' : 'git-row'}
                style={{ height: ROW }}
              >
                <span
                  className="git-node"
                  style={
                    {
                      left: laneX(c.col),
                      width: DOT * 2,
                      height: DOT * 2,
                      '--grad-top': laneColor(lanes, c.col),
                      '--grad-bottom': gradients
                        ? laneColor(lanes, c.col + 1)
                        : laneColor(lanes, c.col),
                      animationDelay: `${-(nodePhase(c.row, commits.length) * NODE_WAVE_SECONDS)}s`
                    } as React.CSSProperties
                  }
                  onMouseEnter={(ev) => {
                    const r = ev.currentTarget.getBoundingClientRect()
                    setTip({ commit: c, x: r.right + 8, y: r.top })
                  }}
                  onMouseLeave={() => setTip(null)}
                  onMouseDown={(ev) => {
                    if (ev.shiftKey) ev.preventDefault()
                  }}
                  onClick={(ev) => {
                    if (ev.shiftKey && onOpenRange) pickCommit(c.hash)
                    else onOpenCommit?.(cwd, c.hash)
                  }}
                  onContextMenu={(ev) => {
                    if (!onOpenCommitSplit) return
                    ev.preventDefault()
                    setTip(null)
                    onOpenCommitSplit(cwd, c.hash)
                  }}
                />
                <span className="git-row-text" style={{ paddingLeft: graphWidth }}>
                  <span className="git-author">{c.author}</span>
                  <span
                    className="git-hash"
                    title="Click to copy commit hash"
                    onClick={() => navigator.clipboard.writeText(c.hash)}
                  >
                    {shortHash(c.hash)}
                  </span>
                </span>
              </div>
            ))}
          </div>
          {range && (
            <div className="git-range-bar">
              <span className="git-range-label">
                {range.linear
                  ? `${range.included.size}${range.partial ? '+' : ''} commit${
                      range.included.size === 1 && !range.partial ? '' : 's'
                    }`
                  : 'Not one line of history'}
              </span>
              <button
                type="button"
                className="git-range-button git-range-review"
                disabled={!range.linear}
                title={
                  range.linear
                    ? `Review ${range.base ? shortHash(range.base) : 'the root'}..${shortHash(range.head)}`
                    : 'Pick two commits where one is an ancestor of the other'
                }
                onClick={reviewRange}
              >
                Review
              </button>
              <button
                type="button"
                className="git-range-button"
                title="Clear the selection (Esc)"
                onClick={() => chooseSelection(null)}
              >
                Clear
              </button>
            </div>
          )}
        </div>
      )}

      {tip && (
        <div className="git-tooltip" style={{ left: tip.x, top: tip.y }}>
          <div className="git-tooltip-subject">{tip.commit.subject}</div>
          <div className="git-tooltip-meta">
            <span className="git-hash">{shortHash(tip.commit.hash)}</span>
            <span>{tip.commit.author}</span>
          </div>
          {onOpenRange && <div className="git-tooltip-hint">Shift+click to select a range</div>}
        </div>
      )}

      {discarding && (
        <DiscardDialog
          path={discarding.path}
          onCancel={() => setDiscarding(null)}
          onConfirm={() => discard(discarding)}
        />
      )}
      {failure && <FailureDialog failure={failure} onDismiss={() => setFailure(null)} />}
    </div>
  )
}

export interface GitViewProps {
  repos: GitRepo[] | null
  gradients?: boolean
  onOpenCommit?: OpenCommit
  onOpenCommitSplit?: OpenCommit
  onOpenDiff?: OpenDiff
  onOpenDiffSplit?: (cwd: string) => void
  onOpenRange?: OpenRange
}

function GitView({
  hidden,
  repos,
  gradients = true,
  ...actions
}: GitViewProps & { hidden: boolean }): React.ReactNode {
  const colors = useGitColors()
  const lanes = colors?.lanes ?? fallbackLanes

  if (!repos) return null
  if (repos.length === 0)
    return hidden ? null : <div className="git-empty">Not a git repository</div>
  return (
    <RepoGroups hidden={hidden} repos={repos} lanes={lanes} gradients={gradients} {...actions} />
  )
}

interface RepoGroupsProps {
  hidden: boolean
  repos: GitRepo[]
  lanes: string[]
  gradients: boolean
  onOpenCommit?: OpenCommit
  onOpenCommitSplit?: OpenCommit
  onOpenDiff?: OpenDiff
  onOpenDiffSplit?: (cwd: string) => void
  onOpenRange?: OpenRange
}

function RepoGroups({
  hidden,
  repos,
  lanes,
  gradients,
  onOpenCommit,
  onOpenCommitSplit,
  onOpenDiff,
  onOpenDiffSplit,
  onOpenRange
}: RepoGroupsProps): React.JSX.Element {
  const groups = Array.from(
    repos.reduce((byCommon, repo) => {
      const group = byCommon.get(repo.common) ?? []
      group.push(repo)
      byCommon.set(repo.common, group)
      return byCommon
    }, new Map<string, GitRepo[]>())
  )
  const grouped = groups.some(([, group]) => group.length > 1)

  return (
    <div className="git-scroll" style={hidden ? { display: 'none' } : undefined}>
      {groups.map(([common, group]) => {
        const title = grouped && (
          <div className="git-worktree-group-title">
            {common
              .replace(/[\\/]+$/, '')
              .split(/[\\/]/)
              .pop()}
          </div>
        )
        const sections = group.map((repo) => (
          <RepoSection
            key={repo.path}
            repo={repo}
            hidden={hidden}
            multi={repos.length > 1}
            lanes={lanes}
            gradients={gradients}
            onOpenCommit={onOpenCommit}
            onOpenCommitSplit={onOpenCommitSplit}
            onOpenDiff={onOpenDiff}
            onOpenDiffSplit={onOpenDiffSplit}
            onOpenRange={onOpenRange}
          />
        ))

        return group.length > 1 ? (
          <div key={common} className="git-worktree-group">
            {title}
            {sections}
          </div>
        ) : (
          <Fragment key={common}>
            {title}
            {sections}
          </Fragment>
        )
      })}
    </div>
  )
}

export default GitView

import { useEffect, useState } from 'react'
import { failureOfError, shortHash, type Failure } from '@renderer/format'
import DiffBody from './DiffBody'
import DiffScroll from './DiffScroll'

type GitRangeDiff = Awaited<ReturnType<typeof window.api.git.rangeDiff>>

interface RangeViewProps {
  active: boolean
  cwd: string
  base: string | null
  head: string
  onOpenCommit?: (cwd: string, hash: string) => void
  onClose?: () => void
}

function RangeView({
  active,
  cwd,
  base,
  head,
  onOpenCommit,
  onClose
}: RangeViewProps): React.JSX.Element {
  const [diff, setDiff] = useState<GitRangeDiff | null>(null)
  const [error, setError] = useState<Failure | null>(null)

  useEffect(() => {
    let cancelled = false

    window.api.git
      .rangeDiff(cwd, base, head)
      .then((result) => {
        if (cancelled) return
        setDiff(result)
        setError(null)
      })
      .catch((err) => {
        if (cancelled) return
        setDiff(null)
        setError(failureOfError(err))
      })

    return () => {
      cancelled = true
    }
  }, [cwd, base, head])

  const span = `${base ? shortHash(base) : 'root'}..${shortHash(head)}`

  const body = (): React.JSX.Element => {
    if (error)
      return (
        <div className="commit-empty">
          Could not read this range of commits: {error.title}
          {error.detail && <pre className="commit-empty-detail">{error.detail}</pre>}
        </div>
      )
    if (!diff) return <div className="commit-empty">Loading…</div>
    const count = `${diff.commits.length}${diff.moreCommits ? '+' : ''}`

    return (
      <>
        <div className="commit-header">
          <div className="commit-subject">
            {count} commit{diff.commits.length === 1 && !diff.moreCommits ? '' : 's'}
          </div>
          <div className="commit-meta">
            <span className="commit-hash">{span}</span>
            <span>{cwd}</span>
          </div>
          <ol className="range-commits">
            {diff.commits.map((commit) => (
              <li key={commit.hash} className="range-commit">
                <button
                  type="button"
                  className="range-commit-hash"
                  title="Open this commit"
                  onClick={() => onOpenCommit?.(cwd, commit.hash)}
                >
                  {shortHash(commit.hash)}
                </button>
                <span className="range-commit-subject">{commit.subject}</span>
                <span className="range-commit-author">{commit.author}</span>
              </li>
            ))}
            {diff.moreCommits && <li className="range-commit range-commit-more">…</li>}
          </ol>
        </div>

        {diff.files.length === 0 ? (
          <div className="commit-empty">These commits change no files</div>
        ) : (
          <DiffBody
            cwd={cwd}
            base={base}
            files={diff.files}
            patch={diff.patch}
            truncated={diff.truncated}
            truncatedNote={`Diff too large to display in full - run git diff ${diff.base} ${diff.head} in a shell to see the rest.`}
            onOpenCommit={onOpenCommit}
          />
        )}
      </>
    )
  }

  return (
    <DiffScroll active={active} onClose={onClose}>
      {body()}
    </DiffScroll>
  )
}

export default RangeView

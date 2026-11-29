import { pullRequestTitle, pullRequestUnits } from '@renderer/pullRequestText'
import type { PullRequestStatus, PullRequestSummary } from '@renderer/usePullRequests'

interface PullRequestBadgeProps {
  pull: PullRequestSummary
  forge: PullRequestStatus['forge']
  onOpen: (url: string) => void
}

function PullRequestBadge({ pull, forge, onOpen }: PullRequestBadgeProps): React.JSX.Element {
  const title = pullRequestTitle(pull, forge)
  return (
    <button
      className="wfm-conflicts wfm-pr"
      type="button"
      title={title}
      aria-label={title.replaceAll('\n', ', ')}
      onClick={() => onOpen(pull.url)}
    >
      {pullRequestUnits(pull, forge).map((unit) => (
        <span key={unit.kind} className={`wfm-unit wfm-pr-${unit.tone}`}>
          <span className="wfm-pr-glyph">{unit.glyph}</span>
          {unit.text}
        </span>
      ))}
    </button>
  )
}

export default PullRequestBadge

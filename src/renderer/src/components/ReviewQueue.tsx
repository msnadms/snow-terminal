import { memo, useMemo, useState } from 'react'
import BrowserTab from './BrowserTab'
import ContextMenu from './ContextMenu'
import ResizeHandle from './ResizeHandle'
import {
  byActivity,
  reviewMark,
  reviewSections,
  reviewTeams,
  stepReview,
  verdictLabels,
  visibleReviews,
  type ReviewItem,
  type ReviewMark,
  type ReviewSectionKey,
  type ReviewTab
} from '@renderer/reviewModel'
import { useCollapsiblePane } from '@renderer/useCollapsiblePane'
import { useReviewQueue } from '@renderer/useReviewQueue'
import {
  usePullRequestHandoff,
  type PendingPullRequest,
  type PullRequestHandoff
} from '@renderer/usePullRequestHandoff'

interface ReviewQueueProps {
  active: boolean
  browserId: number
  savedWidth?: number
  handoff: PullRequestHandoff | null
  onOpenUrl: (url: string) => void
}

const pendingTitles: Record<PendingPullRequest['phase'], string> = {
  checking: 'Looking for a pull request…',
  creating: 'New pull request',
  opened: 'Pull request',
  unlisted: 'Pull request'
}

const pendingNotes: Record<PendingPullRequest['phase'], string> = {
  checking: 'checking',
  creating: 'not created yet',
  opened: 'waiting for the list',
  unlisted: 'not in your list'
}

const checkGlyphs: Record<NonNullable<ReviewItem['checks']>, string> = {
  passed: '\u{f00c}',
  pending: '\u{f017}',
  failed: '\u{f00d}'
}

const markTitles: Record<ReviewMark, string> = {
  new: 'Not opened yet',
  updated: 'New commits since you last opened it',
  seen: ''
}

function ReviewQueue({
  active,
  browserId,
  savedWidth,
  handoff,
  onOpenUrl
}: ReviewQueueProps): React.JSX.Element {
  const { result, loading, seen, refresh, recheck, markSeen } = useReviewQueue(active)
  const [selected, setSelected] = useState<string | null>(null)
  const [browserUrl, setBrowserUrl] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<ReviewSectionKey>>(() => new Set())
  const [menu, setMenu] = useState<{ x: number; y: number; item: ReviewItem } | null>(null)
  const [tab, setTab] = useState<ReviewTab>('requests')
  const [shownHandoff, setShownHandoff] = useState(handoff)
  if (handoff !== shownHandoff) {
    setShownHandoff(handoff)
    if (handoff) {
      setTab('mine')
      setSelected(null)
    }
  }

  const pane = useCollapsiblePane({
    min: 200,
    collapseAt: -Infinity,
    defaultSize: Math.max(260, Math.round(window.innerWidth * 0.2)),
    savedSize: savedWidth,
    maxSize: () => Math.round(window.innerWidth * 0.5),
    persist: (size) => window.api.snowconfig.setLayout({ reviewWidth: size })
  })

  const sections = useMemo(() => reviewSections(result?.items ?? []), [result])
  const mine = useMemo(() => byActivity(result?.mine ?? []), [result])
  const visible = useMemo(
    () => (tab === 'mine' ? mine : visibleReviews(sections, collapsed)),
    [tab, mine, sections, collapsed]
  )

  const show = (url: string): void => {
    if (browserUrl === null) setBrowserUrl(url)
    else window.api.browser.navigate(browserId, url)
  }

  const { pending, onUrl, dismiss } = usePullRequestHandoff({
    active,
    handoff,
    mine,
    show,
    select: setSelected,
    refresh: recheck
  })

  const open = (item: ReviewItem): void => {
    dismiss()
    setSelected(item.key)
    show(item.url)
    if (tab === 'requests') markSeen(item.key, item.headSha)
  }

  const renderPending = (row: PendingPullRequest): React.JSX.Element => (
    <div key="pending" className="review-row review-row-selected review-row-pending">
      <button
        type="button"
        className="review-row-body"
        disabled={row.phase === 'checking'}
        onClick={() => {
          setSelected(null)
          show('ref' in row ? row.url : row.handoff.url)
        }}
      >
        <span className="review-row-top">
          <span className="review-title">
            {'ref' in row && row.title ? row.title : pendingTitles[row.phase]}
          </span>
          {'ref' in row && (
            <span className="review-number">
              ({row.handoff.forge === 'azure' ? '!' : '#'}
              {row.ref.number})
            </span>
          )}
        </span>
        <span className="review-meta">
          {row.handoff.branch} | {pendingNotes[row.phase]}
        </span>
      </button>
      <button type="button" className="review-pending-dismiss" onClick={dismiss} title="Dismiss">
        {'\u{f00d}'}
      </button>
    </div>
  )

  const toggleSection = (key: ReviewSectionKey): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const delta =
      e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0
    if (delta === 0) return
    e.preventDefault()
    const next = stepReview(visible, selected, delta)
    if (next && next.key !== selected) {
      open(next)
      document
        .querySelector(`[data-review-key="${CSS.escape(next.key)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    }
  }

  const count = result?.items.length ?? 0

  const renderRow = (item: ReviewItem): React.JSX.Element => {
    const mark = tab === 'mine' ? 'seen' : reviewMark(item, seen)
    const teams = reviewTeams(item)
    return (
      <button
        key={item.key}
        type="button"
        data-review-key={item.key}
        className={`review-row${item.key === selected ? ' review-row-selected' : tab === 'requests' && mark === 'seen' ? ' review-row-viewed' : ''}`}
        onClick={() => open(item)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, item })
        }}
        title={item.title}
      >
        <span className="review-row-body">
          <span className="review-row-top">
            {mark !== 'seen' && (
              <span className={`review-mark review-mark-${mark}`} title={markTitles[mark]} />
            )}
            <span className="review-title">{item.title}</span>
            <span className="review-number">
              ({item.forge === 'azure' ? '!' : '#'}
              {item.number})
            </span>
          </span>
          <span className="review-meta">
            {item.repo}
            {tab === 'requests' && ` | ${item.author}`}
            {teams && ` | ${teams}`}
            {tab === 'mine' && item.draft && ' | draft'}
            {item.verdict && (
              <>
                {' | '}
                <span className={`review-verdict review-verdict-${item.verdict}`}>
                  {verdictLabels[item.verdict]}
                </span>
              </>
            )}
            {mark === 'updated' && (
              <>
                {' | '}
                <span className="review-updated">new commits</span>
              </>
            )}
          </span>
        </span>
        {item.checks && (
          <span
            className={`review-checks review-checks-${item.checks}`}
            title={`Checks ${item.checks}`}
          >
            {checkGlyphs[item.checks]}
          </span>
        )}
      </button>
    )
  }

  return (
    <div className="review-queue" style={{ display: active ? 'flex' : 'none' }}>
      <div className="review-list" style={{ width: pane.size }} tabIndex={0} onKeyDown={onKeyDown}>
        <div className="review-header">
          <div className="review-tabs" role="tablist">
            {(
              [
                ['requests', 'Requests', count],
                ['mine', 'Mine', mine.length]
              ] as const
            ).map(([key, label, n]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`review-tab${tab === key ? ' review-tab-active' : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
                {n > 0 && <span className="review-count">{n}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`review-refresh${loading ? ' review-refresh-busy' : ''}`}
            onClick={refresh}
            disabled={loading}
            title="Refresh"
          >
            {'\u{f021}'}
          </button>
        </div>
        {tab === 'mine' && pending && renderPending(pending)}
        {result === null
          ? !pending && (
              <div className="review-empty-list">{loading ? 'Looking for pull requests…' : ''}</div>
            )
          : tab === 'mine'
            ? mine.map(renderRow)
            : sections.map(
                (section) =>
                  section.items.length > 0 && (
                    <div key={section.key} className="review-section">
                      <button
                        type="button"
                        className="review-section-title"
                        onClick={() => toggleSection(section.key)}
                      >
                        <span className="review-section-chevron">
                          {collapsed.has(section.key) ? '\u{f0da}' : '\u{f0d7}'}
                        </span>
                        {section.title}
                        <span className="review-section-count">{section.items.length}</span>
                      </button>
                      {!collapsed.has(section.key) && section.items.map(renderRow)}
                    </div>
                  )
              )}
        {result !== null &&
          (tab === 'mine' ? mine : result.items).length === 0 &&
          !(tab === 'mine' && pending) &&
          result.errors.length === 0 && (
            <div className="review-empty-list">
              {tab === 'mine'
                ? 'You have no open pull requests.'
                : 'Nothing is waiting on your review.'}
            </div>
          )}
        {result?.errors.map((error) => (
          <div
            key={`${error.source}\n${error.error}`}
            className="review-error"
            title={error.detail}
          >
            <span className="review-error-source">{error.source}</span>
            {error.error}
            {error.detail && <span className="review-error-detail">{error.detail}</span>}
          </div>
        ))}
      </div>
      <ResizeHandle
        axis="x"
        onStart={pane.onStart}
        onResize={(delta) => pane.onResize(-delta)}
        onEnd={pane.onEnd}
      />
      <div className="review-browser">
        {browserUrl === null ? (
          <div className="review-placeholder">Select a pull request to open it here.</div>
        ) : (
          <BrowserTab
            id={browserId}
            initialUrl={browserUrl}
            active={active && menu === null}
            onUrl={onUrl}
          />
        )}
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button
            className="context-menu-item"
            onClick={() => {
              onOpenUrl(menu.item.url)
              setMenu(null)
            }}
          >
            Open in browser tab
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              void navigator.clipboard.writeText(menu.item.url)
              setMenu(null)
            }}
          >
            Copy link
          </button>
        </ContextMenu>
      )}
    </div>
  )
}

export default memo(ReviewQueue)

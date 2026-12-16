import { memo, useMemo, useState } from 'react'
import BrowserTab from './BrowserTab'
import ContextMenu from './ContextMenu'
import ResizeHandle from './ResizeHandle'
import {
  reviewMark,
  reviewSections,
  reviewTeams,
  stepReview,
  visibleReviews,
  type ReviewItem,
  type ReviewMark,
  type ReviewSectionKey
} from '@renderer/reviewModel'
import { useCollapsiblePane } from '@renderer/useCollapsiblePane'
import { useReviewQueue } from '@renderer/useReviewQueue'

interface ReviewQueueProps {
  active: boolean
  browserId: number
  savedWidth?: number
  onOpenUrl: (url: string) => void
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
  onOpenUrl
}: ReviewQueueProps): React.JSX.Element {
  const { result, loading, seen, refresh, markSeen } = useReviewQueue(active)
  const [selected, setSelected] = useState<string | null>(null)
  const [browserUrl, setBrowserUrl] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<ReviewSectionKey>>(
    () => new Set(['reviewed'])
  )
  const [menu, setMenu] = useState<{ x: number; y: number; item: ReviewItem } | null>(null)

  const pane = useCollapsiblePane({
    min: 200,
    collapseAt: -Infinity,
    defaultSize: Math.max(260, Math.round(window.innerWidth * 0.2)),
    savedSize: savedWidth,
    maxSize: () => Math.round(window.innerWidth * 0.5),
    persist: (size) => window.api.snowconfig.setLayout({ reviewWidth: size })
  })

  const sections = useMemo(() => reviewSections(result?.items ?? []), [result])
  const visible = useMemo(() => visibleReviews(sections, collapsed), [sections, collapsed])

  const open = (item: ReviewItem): void => {
    setSelected(item.key)
    if (browserUrl === null) setBrowserUrl(item.url)
    else window.api.browser.navigate(browserId, item.url)
    markSeen(item.key, item.headSha)
  }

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

  const count = sections
    .filter((section) => section.key !== 'reviewed')
    .reduce((sum, section) => sum + section.items.length, 0)

  const renderRow = (item: ReviewItem): React.JSX.Element => {
    const mark = reviewMark(item, seen)
    const teams = reviewTeams(item)
    return (
      <button
        key={item.key}
        type="button"
        data-review-key={item.key}
        className={`review-row${item.key === selected ? ' review-row-selected' : ''}`}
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
            {item.repo} | {item.author}
            {teams && ` | ${teams}`}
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
          <span>Reviews</span>
          {count > 0 && <span className="review-count">{count}</span>}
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
        {result === null ? (
          <div className="review-empty-list">{loading ? 'Looking for review requests…' : ''}</div>
        ) : (
          sections.map(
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
          )
        )}
        {result !== null && result.items.length === 0 && result.errors.length === 0 && (
          <div className="review-empty-list">Nothing is waiting on your review.</div>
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
          <BrowserTab id={browserId} initialUrl={browserUrl} active={active && menu === null} />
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

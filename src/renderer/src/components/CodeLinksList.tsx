import {
  ambiguousNames,
  codeLinkKey,
  type TabTurn,
  type CodeLinkTarget,
  type TabCodeLinks
} from '@renderer/appModel'

export interface CodeLinksListProps {
  links?: TabCodeLinks
  turn?: TabTurn
  onOpenLink?: (target: Omit<CodeLinkTarget, 'key'>) => void
  onOpenLinkSplit?: (target: Omit<CodeLinkTarget, 'key'>) => void
  onOpenTurn?: () => void
}

function split(file: string): { dir: string; name: string } {
  const at = file.lastIndexOf('/')
  return at === -1
    ? { dir: '', name: file }
    : { dir: file.slice(0, at + 1), name: file.slice(at + 1) }
}

function CodeLinksList({
  links,
  turn,
  onOpenLink,
  onOpenLinkSplit,
  onOpenTurn
}: CodeLinksListProps): React.JSX.Element {
  if (!turn && (!links || links.items.length === 0))
    return <div className="git-empty">No code links from the agent yet</div>

  const ambiguous = ambiguousNames(links?.items.map((link) => link.path) ?? [])

  return (
    <div className="code-links">
      {turn && (
        <button
          className="code-link-row code-link-turn"
          disabled={!onOpenTurn}
          title={`Changes since this turn's prompt\n${turn.root}`}
          onClick={() => onOpenTurn?.()}
        >
          <span className="code-link-name">
            {turn.end || !turn.live ? 'Last turn' : 'Current turn'}
          </span>
          <span className="code-link-turn-state">
            {turn.end ? 'changes' : turn.live ? 'in progress' : 'unfinished'}
          </span>
        </button>
      )}
      {links?.items.map((link) => {
        const { dir, name } = split(link.path)
        const lines = link.line ? `:${link.line}${link.endLine ? `-${link.endLine}` : ''}` : ''
        const key = codeLinkKey(links.root, link)
        const unopened = !links.opened.includes(key)
        return (
          <button
            key={key}
            className={`code-link-row${unopened ? '' : ' code-link-opened'}`}
            disabled={!onOpenLink}
            title={`${link.path}${lines}`}
            onClick={() => onOpenLink?.({ root: links.root, ...link })}
            onContextMenu={(event) => {
              if (!onOpenLinkSplit) return
              event.preventDefault()
              onOpenLinkSplit({ root: links.root, ...link })
            }}
          >
            {unopened && <span className="code-link-unopened" aria-label="Not opened yet" />}
            {ambiguous.has(name) && <span className="code-link-dir">{dir}</span>}
            <span className="code-link-name">{name}</span>
            {lines && <span className="code-link-lines">{lines}</span>}
          </button>
        )
      })}
    </div>
  )
}

export default CodeLinksList

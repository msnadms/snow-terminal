import type { FileLocation } from '@renderer/appModel'
import { wordParts, type NavHit, type NavKind } from '@renderer/codeNav'
import type { CodeSearch } from '@renderer/useCodeSearch'

export interface CodeSearchResultsProps {
  search: CodeSearch | null
  onOpen: (location: FileLocation) => void
  onClear: () => void
}

const groupTitles: Record<NavKind, string> = {
  definition: 'Definitions',
  implementation: 'Implementations',
  reference: 'References'
}

function byFile(hits: NavHit[]): { path: string; hits: NavHit[] }[] {
  const files: { path: string; hits: NavHit[] }[] = []
  for (const hit of hits) {
    const last = files[files.length - 1]
    if (last?.path === hit.path) last.hits.push(hit)
    else files.push({ path: hit.path, hits: [hit] })
  }
  return files
}

function split(file: string): { dir: string; name: string } {
  const at = file.lastIndexOf('/')
  return at === -1
    ? { dir: '', name: file }
    : { dir: file.slice(0, at + 1), name: file.slice(at + 1) }
}

function CodeSearchResults({ search, onOpen, onClear }: CodeSearchResultsProps): React.JSX.Element {
  if (!search)
    return (
      <div className="git-empty">
        Ctrl+click a word in a file view to go to its definition, or right-click it to find
        references
      </div>
    )

  const { result, word, root } = search
  const found = result && 'groups' in result ? result : null
  const groups = found?.groups
  const defined = !!groups && groups.definition.length + groups.implementation.length > 0
  const kinds: NavKind[] =
    search.mode === 'references'
      ? ['definition', 'implementation', 'reference']
      : defined
        ? ['definition', 'implementation']
        : ['reference']
  const total = groups ? kinds.reduce((n, kind) => n + groups[kind].length, 0) : 0

  return (
    <div className="code-search">
      <div className="code-search-header">
        <span className="code-search-title" title={root}>
          {search.mode === 'references' ? 'References to' : 'Definitions of'} <code>{word}</code>
          {found && (
            <span className="code-search-count">
              {total}
              {found.truncated ? '+' : ''}
            </span>
          )}
        </span>
        <button type="button" className="find-button" title="Clear results" onClick={onClear}>
          ✕
        </button>
      </div>
      {!result && <div className="code-search-note">Searching…</div>}
      {result && 'error' in result && <div className="code-search-note">{result.error}</div>}
      {groups && total === 0 && (
        <div className="code-search-note">No matches in this repository</div>
      )}
      {groups && search.mode === 'definition' && !defined && total > 0 && (
        <div className="code-search-note">No definition found, showing every match</div>
      )}
      {groups &&
        kinds.map(
          (kind) =>
            groups[kind].length > 0 && (
              <div key={kind} className="code-search-group">
                {kinds.length > 1 && (
                  <div className="code-search-group-title">
                    {groupTitles[kind]} - {groups[kind].length}
                  </div>
                )}
                {byFile(groups[kind]).map((file) => {
                  const { dir, name } = split(file.path)
                  return (
                    <div key={file.path} className="code-search-file">
                      <div className="code-search-file-name" title={file.path}>
                        <span>{name}</span>
                        {dir && <span className="code-search-file-dir">{dir}</span>}
                      </div>
                      {file.hits.map((hit) => (
                        <button
                          key={hit.line}
                          type="button"
                          className="code-search-row"
                          title={`${hit.path}:${hit.line}`}
                          onClick={() => onOpen({ root, path: hit.path, line: hit.line })}
                        >
                          <span className="code-search-line">{hit.line}</span>
                          <span className="code-search-text">
                            {wordParts(hit.text.trim(), word).map((part, i) =>
                              part.match ? <mark key={i}>{part.text}</mark> : part.text
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                })}
              </div>
            )
        )}
    </div>
  )
}

export default CodeSearchResults

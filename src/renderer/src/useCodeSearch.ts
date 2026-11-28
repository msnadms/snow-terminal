import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import type { FileLocation } from './appModel'
import { definitionTarget, groupHits, type NavGroups, type NavMode } from './codeNav'

export type CodeSearchRequest = {
  root: string
  file: string
  word: string
  line?: number
  mode: NavMode
}

export type CodeSearch = CodeSearchRequest & {
  key: number
  result: { groups: NavGroups; truncated: boolean } | { error: string } | null
}

export const CodeSearchContext = createContext<((request: CodeSearchRequest) => void) | null>(null)

export function useCodeSearch<Owner>(
  onJump: (location: FileLocation) => void,
  onShow: (owner: Owner) => void,
  owner: Owner
): { search: CodeSearch | null; run: (request: CodeSearchRequest) => void; clear: () => void } {
  const [search, setSearch] = useState<CodeSearch | null>(null)
  const latest = useRef(0)
  const handlers = useRef({ onJump, onShow, owner })
  useEffect(() => {
    handlers.current = { onJump, onShow, owner }
  })

  const run = useCallback((request: CodeSearchRequest): void => {
    const key = ++latest.current
    const requester = handlers.current.owner
    const show = (): void => handlers.current.onShow(requester)
    if (request.mode === 'references') {
      setSearch({ ...request, key, result: null })
      show()
    }
    window.api.code
      .search(request.root, request.word)
      .catch(() => ({ error: 'Search failed' }))
      .then((result) => {
        if (key !== latest.current) return
        if ('error' in result) {
          setSearch({ ...request, key, result })
          show()
          return
        }
        const { root } = result
        const groups = groupHits(result.hits, request.word, request.file)
        const jump =
          request.mode === 'definition'
            ? definitionTarget(groups, request.file, request.line)
            : null
        if (jump && jump !== 'self') {
          handlers.current.onJump({ root, path: jump.path, line: jump.line })
          return
        }
        setSearch({
          ...request,
          root,
          mode: jump === 'self' ? 'references' : request.mode,
          key,
          result: { groups, truncated: result.truncated }
        })
        if (request.mode === 'definition') show()
      })
  }, [])

  const clear = useCallback((): void => {
    latest.current += 1
    setSearch(null)
  }, [])

  return { search, run, clear }
}

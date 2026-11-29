import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ContextMenu from './ContextMenu'
import { wordRangeAtPoint, type NavMode } from '@renderer/codeNav'
import { isMac } from '@renderer/keybinds'
import { CodeSearchContext, type CodeSearchRequest } from '@renderer/useCodeSearch'

export type SearchTarget = Omit<CodeSearchRequest, 'mode' | 'word'>
type WordRequest = Omit<CodeSearchRequest, 'mode'>

export interface WordSearch {
  enabled: boolean
  onMouseMove?: (event: React.MouseEvent) => void
  onMouseLeave?: () => void
  onClick: (event: React.MouseEvent, cell: Element | null, target: SearchTarget) => void
  onContextMenu: (event: React.MouseEvent, cell: Element | null, target: SearchTarget) => void
  menu: React.ReactNode
}

const HOVER = 'snow-word-hover'
const ARMED = 'code-search-armed'
let hoverOwner: object | null = null

type ModifierListener = (held: boolean) => void
const modifierListeners = new Set<ModifierListener>()

function modifierKey(event: KeyboardEvent): boolean {
  return isMac ? event.key === 'Meta' : event.key === 'Control'
}

function onModifierKey(event: KeyboardEvent): void {
  if (!modifierKey(event)) return
  const held = event.type === 'keydown'
  for (const listener of modifierListeners) listener(held)
}

function onWindowBlur(): void {
  for (const listener of modifierListeners) listener(false)
}

function listenModifier(listener: ModifierListener): () => void {
  if (modifierListeners.size === 0) {
    window.addEventListener('keydown', onModifierKey, true)
    window.addEventListener('keyup', onModifierKey, true)
    window.addEventListener('blur', onWindowBlur)
  }
  modifierListeners.add(listener)
  return () => {
    modifierListeners.delete(listener)
    if (modifierListeners.size > 0) return
    window.removeEventListener('keydown', onModifierKey, true)
    window.removeEventListener('keyup', onModifierKey, true)
    window.removeEventListener('blur', onWindowBlur)
  }
}

function modifierHeld(event: React.MouseEvent): boolean {
  return isMac ? event.metaKey : event.ctrlKey
}

function sameRange(a: Range | null, b: Range | null): boolean {
  if (!a || !b) return a === b
  return (
    a.startContainer === b.startContainer &&
    a.startOffset === b.startOffset &&
    a.endContainer === b.endContainer &&
    a.endOffset === b.endOffset
  )
}

type Pointer = { target: Element; x: number; y: number }

function wordAt(pointer: Pointer, cell: Element | null): { word: string; range: Range } | null {
  return cell && cell.contains(pointer.target) ? wordRangeAtPoint(cell, pointer.x, pointer.y) : null
}

function wordIn(
  event: React.MouseEvent,
  cell: Element | null
): { word: string; range: Range } | null {
  return wordAt({ target: event.target as Element, x: event.clientX, y: event.clientY }, cell)
}

function stop(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

export function useWordSearch(cellSelector: string, clickMode: NavMode = 'definition'): WordSearch {
  const onSearch = useContext(CodeSearchContext)
  const [menu, setMenu] = useState<{ request: WordRequest; x: number; y: number } | null>(null)
  const hovered = useRef<Range | null>(null)
  const pointer = useRef<Pointer | null>(null)
  const host = useRef<Element | null>(null)
  const owner = useRef({})
  const closeMenu = useCallback(() => setMenu(null), [])

  const hover = useCallback((range: Range | null): void => {
    host.current?.classList.toggle(ARMED, range !== null)
    if (sameRange(range, hovered.current) && (range === null || hoverOwner === owner.current))
      return
    hovered.current = range
    if (range) {
      hoverOwner = owner.current
      CSS.highlights.set(HOVER, new Highlight(range))
    } else if (hoverOwner === owner.current) {
      hoverOwner = null
      CSS.highlights.delete(HOVER)
    }
  }, [])

  useEffect(() => () => hover(null), [hover])

  const update = useCallback(
    (held: boolean): void => {
      const at = pointer.current
      hover(held && at ? (wordAt(at, at.target.closest(cellSelector))?.range ?? null) : null)
    },
    [cellSelector, hover]
  )

  useEffect(() => {
    if (!onSearch) return
    return listenModifier((held) => {
      if (pointer.current) update(held)
    })
  }, [onSearch, update])

  const run = useCallback(
    (request: WordRequest, mode: NavMode): void => {
      setMenu(null)
      hover(null)
      onSearch?.({ ...request, mode })
    },
    [onSearch, hover]
  )

  const onMouseMove = useCallback(
    (event: React.MouseEvent): void => {
      host.current = event.currentTarget
      pointer.current = { target: event.target as Element, x: event.clientX, y: event.clientY }
      update(modifierHeld(event))
    },
    [update]
  )

  const onMouseLeave = useCallback((): void => {
    pointer.current = null
    update(false)
  }, [update])

  const onClick = useCallback(
    (event: React.MouseEvent, cell: Element | null, target: SearchTarget): void => {
      if (!onSearch || !modifierHeld(event)) return
      const word = wordIn(event, cell)?.word
      if (!word) return
      event.preventDefault()
      run({ ...target, word }, clickMode)
    },
    [onSearch, run, clickMode]
  )

  const onContextMenu = useCallback(
    (event: React.MouseEvent, cell: Element | null, target: SearchTarget): void => {
      if (!onSearch) return
      const word = wordIn(event, cell)?.word
      if (!word) return
      event.preventDefault()
      setMenu({ request: { ...target, word }, x: event.clientX, y: event.clientY })
    },
    [onSearch]
  )

  const menuNode = useMemo(
    () =>
      menu &&
      createPortal(
        <div onClick={stop} onContextMenu={stop} onMouseMove={stop} onMouseLeave={stop}>
          <ContextMenu x={menu.x} y={menu.y} onClose={closeMenu}>
            <button
              className="context-menu-item context-menu-item--action"
              onClick={() => run(menu.request, 'definition')}
            >
              Go to definition of {menu.request.word}
            </button>
            <button
              className="context-menu-item context-menu-item--action"
              onClick={() => run(menu.request, 'references')}
            >
              Find references to {menu.request.word}
            </button>
          </ContextMenu>
        </div>,
        document.body
      ),
    [menu, closeMenu, run]
  )

  return {
    enabled: !!onSearch,
    onMouseMove: onSearch ? onMouseMove : undefined,
    onMouseLeave: onSearch ? onMouseLeave : undefined,
    onClick,
    onContextMenu,
    menu: menuNode
  }
}

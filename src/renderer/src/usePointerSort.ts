import { useCallback, useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'

const threshold = 4

type Span = { left: number; right: number }

const centerOf = (span: Span): number => (span.left + span.right) / 2

export function sortTarget(spans: Span[], from: number, dx: number): number {
  let to = from
  if (dx < 0) {
    const left = spans[from].left + dx
    while (to > 0 && left < centerOf(spans[to - 1])) to--
  } else {
    const right = spans[from].right + dx
    while (to < spans.length - 1 && right > centerOf(spans[to + 1])) to++
  }
  return to
}

export function sortOffset(index: number, from: number, to: number, shift: number): number {
  if (from < index && index <= to) return -shift
  if (to <= index && index < from) return shift
  return 0
}

const swallowClick = (): void => {
  const swallow = (e: MouseEvent): void => {
    e.stopPropagation()
    e.preventDefault()
  }
  window.addEventListener('click', swallow, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
}

export function usePointerSort(
  onSort: (list: string, from: number, to: number, count: number) => void
): (e: React.PointerEvent<HTMLElement>) => void {
  const onSortRef = useRef(onSort)
  useLayoutEffect(() => {
    onSortRef.current = onSort
  })

  return useCallback((e: React.PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('[data-sort-ignore]')) return
    const item = target
      .closest<HTMLElement>('[data-sort-grip]')
      ?.closest<HTMLElement>('[data-sort-item]')
    const list = item?.parentElement
    const listId = list?.dataset.sortList
    if (!item || !list || listId == null) return
    const siblings = Array.from(list.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.dataset.sortItem != null
    )
    const from = siblings.indexOf(item)
    if (from === -1 || siblings.length < 2) return

    const startX = e.clientX
    const rects = siblings.map((el) => el.getBoundingClientRect())
    const last = rects.length - 1
    const gap =
      from < last
        ? rects[from + 1].left - rects[from].right
        : rects[from].left - rects[from - 1].right
    const shift = rects[from].width + gap
    const minDx = rects[0].left - rects[from].left
    const maxDx = rects[last].right - rects[from].right
    let active = false
    let to = from

    const reset = (): void => {
      list.classList.remove('sort-list-active')
      item.classList.remove('sort-item-dragging')
      for (const el of siblings) el.style.transform = ''
    }

    const move = (event: PointerEvent): void => {
      const raw = event.clientX - startX
      if (!active) {
        if (Math.abs(raw) < threshold) return
        active = true
        list.classList.add('sort-list-active')
        item.classList.add('sort-item-dragging')
      }
      const dx = Math.min(maxDx, Math.max(minDx, raw))
      to = sortTarget(rects, from, dx)
      siblings.forEach((el, index) => {
        el.style.transform =
          index === from
            ? `translateX(${dx}px)`
            : `translateX(${sortOffset(index, from, to, shift)}px)`
      })
    }

    const stop = (event: PointerEvent): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      if (!active) return
      reset()
      swallowClick()
      if (event.type === 'pointerup' && to !== from)
        flushSync(() => onSortRef.current(listId, from, to, siblings.length))
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }, [])
}

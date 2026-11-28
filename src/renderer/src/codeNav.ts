export type NavHit = { path: string; line: number; text: string }
export type NavKind = 'definition' | 'implementation' | 'reference'
export type NavMode = 'definition' | 'references'
export type NavGroups = Record<NavKind, NavHit[]>
export type WordSpan = { word: string; start: number; end: number }

const wordChar = /[\p{L}\p{N}_$]/u
const modifiers =
  '(?:export|default|public|private|protected|internal|static|async|override|readonly|abstract|virtual|final|sealed|extern|inline|unsafe|pub(?:\\([^)]*\\))?|get|set|\\*)'
const controlWords =
  /^\s*(?:return|new|await|throw|else|yield|case|delete|typeof|void|in|of|echo|print|go|defer|not|and|or|if|while|for|switch|catch|elif|unless|until)\b/
const importLine =
  /^\s*(?:import|from|export\s*\{|export\s+\*|#\s*include|using|require|use|extern\s+crate)\b/
const commentLine = /^\s*(?:\/\/|\/\*|\*|#(?!\s*define\b)|--|;)/

export function wordAt(text: string, offset: number): WordSpan | null {
  let start = Math.max(0, Math.min(offset, text.length))
  if (!wordChar.test(text[start] ?? '') && wordChar.test(text[start - 1] ?? '')) start -= 1
  if (!wordChar.test(text[start] ?? '')) return null
  let end = start
  while (start > 0 && wordChar.test(text[start - 1])) start -= 1
  while (end < text.length && wordChar.test(text[end])) end += 1
  const word = text.slice(start, end)
  return /^\p{N}/u.test(word) || !/[\p{L}_]/u.test(word) ? null : { word, start, end }
}

function bounded(word: string): string {
  return `(?<![\\p{L}\\p{N}_$])${word.replace(/\$/g, '\\$')}(?![\\p{L}\\p{N}_$])`
}

function definitionPatterns(word: string): RegExp[] {
  const w = bounded(word)
  return [
    new RegExp(
      `\\b(?:function\\*?|class|interface|type|enum|namespace|module|struct|trait|fn|func|record|protocol|union|typedef|object|sub|proc|defmodule|defp?|defmacro|macro_rules!)\\s+(?:\\([^)]*\\)\\s*)?(?:[\\p{L}\\p{N}_$]+\\.)?${w}(?!\\s*[,}])`,
      'u'
    ),
    new RegExp(`\\b(?:const|let|var|val|static|my|our)\\s+(?:mut\\s+)?${w}\\s*(?:[:=;]|$)`, 'u'),
    new RegExp(`#\\s*define\\s+${w}`, 'u'),
    new RegExp(`^(?:export\\s+)?${w}\\s*(?::[^=]+)?=(?![=>])`, 'u'),
    new RegExp(
      `^\\s*(?:[\\p{L}\\p{N}_$]+\\s*,\\s*)*${w}(?:\\s*,\\s*[\\p{L}\\p{N}_$]+)*\\s*:=`,
      'u'
    ),
    new RegExp(
      `^\\s*(?:${modifiers}\\s+)*${w}\\s*(?:<[^>]*>)?\\s*\\([^;]*\\)\\s*(?::[^;=]*)?\\{\\s*$`,
      'u'
    ),
    new RegExp(
      `^\\s*(?:${modifiers}\\s+)*${w}\\s*[?!]?\\s*[:=]\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]*)?=>|[\\p{L}_$][\\p{L}\\p{N}_$]*\\s*=>)`,
      'u'
    ),
    new RegExp(
      `^\\s*(?:(?:[\\p{L}\\p{N}_$<>\\[\\]*&,.]|::)+\\s+)+\\**${w}\\s*\\([^;]*\\)\\s*(?:const\\s*)?(?:->[^;{]*)?(?:\\{\\s*)?$`,
      'u'
    ),
    new RegExp(`^\\s*(?:[\\p{L}\\p{N}_$<>\\[\\],.?]+\\s+)+${w}\\s*\\{\\s*(?:get|set|init)\\b`, 'u')
  ]
}

function implementationPatterns(word: string): RegExp[] {
  const w = bounded(word)
  return [
    new RegExp(
      `\\b(?:class|interface|struct|record|object|enum)\\b[^{]*\\b(?:implements|extends)\\b[^{]*${w}`,
      'u'
    ),
    new RegExp(`^\\s*(?:unsafe\\s+)?impl\\b[^{]*${w}`, 'u'),
    new RegExp(
      `\\b(?:class|struct|record|object|enum)\\s+[\\p{L}\\p{N}_$]+(?:<[^>]*>)?(?:\\([^)]*\\))?\\s*:\\s*[^{]*${w}`,
      'u'
    ),
    new RegExp(`\\bclass\\s+[\\p{L}\\p{N}_$]+\\s*\\([^)]*${w}`, 'u')
  ]
}

const declarationWords = /\b(?:function|class|def|fn|func)\b/

function classifier(word: string): (text: string) => NavKind {
  const definitions = definitionPatterns(word)
  const implementations = implementationPatterns(word)
  return (text) => {
    if (importLine.test(text) || commentLine.test(text)) return 'reference'
    if (definitions.some((pattern) => pattern.test(text)))
      return controlWords.test(text) && !declarationWords.test(text) ? 'reference' : 'definition'
    if (implementations.some((pattern) => pattern.test(text))) return 'implementation'
    return 'reference'
  }
}

function sharedSegments(a: string, b: string): number {
  const left = a.split('/').slice(0, -1)
  const right = b.split('/').slice(0, -1)
  let n = 0
  while (n < left.length && n < right.length && left[n] === right[n]) n += 1
  return n
}

export function groupHits(hits: NavHit[], word: string, file: string): NavGroups {
  const groups: NavGroups = { definition: [], implementation: [], reference: [] }
  const kindOf = classifier(word)
  for (const hit of hits) groups[kindOf(hit.text)].push(hit)
  const order = (a: NavHit, b: NavHit): number =>
    Number(b.path === file) - Number(a.path === file) ||
    sharedSegments(b.path, file) - sharedSegments(a.path, file) ||
    a.path.localeCompare(b.path) ||
    a.line - b.line
  for (const kind of Object.keys(groups) as NavKind[]) groups[kind].sort(order)
  return groups
}

export function definitionTarget(
  groups: NavGroups,
  file: string,
  line?: number
): NavHit | null | 'self' {
  const others = groups.definition.filter((hit) => hit.path !== file || hit.line !== line)
  if (others.length === 1) return others[0]
  if (others.length === 0 && groups.definition.length > 0) return 'self'
  return null
}

function boundaryAt(container: Element, offset: number): { node: Node; offset: number } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let remaining = offset
  let last: Text | null = null
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (remaining <= node.data.length) return { node, offset: remaining }
    remaining -= node.data.length
    last = node
  }
  return last ? { node: last, offset: last.data.length } : { node: container, offset: 0 }
}

export function wordRangeAtPoint(
  container: Element,
  x: number,
  y: number
): { word: string; range: Range } | null {
  const caret = document.caretPositionFromPoint(x, y)
  if (!caret || !container.contains(caret.offsetNode)) return null
  const before = document.createRange()
  before.setStart(container, 0)
  before.setEnd(caret.offsetNode, caret.offset)
  const span = wordAt(container.textContent ?? '', before.toString().length)
  if (!span) return null
  const start = boundaryAt(container, span.start)
  const end = boundaryAt(container, span.end)
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const over = [...range.getClientRects()].some(
    (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  )
  return over ? { word: span.word, range } : null
}

export function wordParts(text: string, word: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = []
  let from = 0
  let at = text.indexOf(word)
  while (at !== -1) {
    const before = text[at - 1] ?? ''
    const after = text[at + word.length] ?? ''
    if (!wordChar.test(before) && !wordChar.test(after)) {
      if (at > from) parts.push({ text: text.slice(from, at), match: false })
      parts.push({ text: word, match: true })
      from = at + word.length
    }
    at = text.indexOf(word, at + word.length)
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false })
  return parts
}

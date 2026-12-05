export type RangeCommit = { hash: string; row: number; parents: string[] }

export type RangeSelection =
  | { kind: 'pick'; anchor: string; end: string }
  | { kind: 'branch'; branch: string | null; base: string; head: string }

export interface GraphRange {
  base: string | null
  head: string
  included: Set<string>
  linear: boolean
  partial: boolean
}

function reachable(byHash: Map<string, RangeCommit>, start: string | null): Set<string> {
  const seen = new Set<string>()
  const stack = start ? [start] : []
  while (stack.length > 0) {
    const hash = stack.pop()!
    const commit = byHash.get(hash)
    if (!commit || seen.has(hash)) continue
    seen.add(hash)
    stack.push(...commit.parents)
  }
  return seen
}

function between(byHash: Map<string, RangeCommit>, base: string | null, head: string): Set<string> {
  const excluded = reachable(byHash, base)
  return new Set([...reachable(byHash, head)].filter((hash) => !excluded.has(hash)))
}

function escapesLog(
  byHash: Map<string, RangeCommit>,
  included: Set<string>,
  base: string | null
): boolean {
  return [...included].some((hash) =>
    byHash.get(hash)!.parents.some((parent) => parent !== base && !byHash.has(parent))
  )
}

export function selectionRange(
  commits: RangeCommit[],
  selection: RangeSelection | null
): GraphRange | null {
  if (!selection) return null
  const byHash = new Map(commits.map((c) => [c.hash, c]))

  if (selection.kind === 'branch') {
    if (!byHash.has(selection.head) || selection.base === selection.head) return null
    const included = between(byHash, selection.base, selection.head)
    return {
      base: selection.base,
      head: selection.head,
      included,
      linear: true,
      partial: !byHash.has(selection.base) || escapesLog(byHash, included, selection.base)
    }
  }

  const first = byHash.get(selection.anchor)
  const second = byHash.get(selection.end)
  if (!first || !second) return null
  const [newer, older] = first.row <= second.row ? [first, second] : [second, first]
  const base = older.parents[0] ?? null
  if (!reachable(byHash, newer.hash).has(older.hash))
    return {
      base,
      head: newer.hash,
      included: new Set([newer.hash, older.hash]),
      linear: false,
      partial: false
    }
  const included = between(byHash, base, newer.hash)
  return {
    base,
    head: newer.hash,
    included,
    linear: true,
    partial: escapesLog(byHash, included, base)
  }
}

export function extendSelection(selection: RangeSelection | null, hash: string): RangeSelection {
  return selection?.kind === 'pick'
    ? { kind: 'pick', anchor: selection.anchor, end: hash }
    : { kind: 'pick', anchor: hash, end: hash }
}

export function headOf(commits: { hash: string; refs: string }[]): string | null {
  const head = commits.find((c) =>
    c.refs.split(', ').some((ref) => ref === 'HEAD' || ref.startsWith('HEAD -> '))
  )
  return head?.hash ?? null
}

import type { PullRequestStatus, PullRequestSummary } from '@renderer/usePullRequests'

export type PullRequestTone = 'neutral' | 'success' | 'warning' | 'danger' | 'faint'

export interface PullRequestUnit {
  kind: 'pull' | 'conflicts' | 'review' | 'checks' | 'threads'
  tone: PullRequestTone
  glyph: string
  text: string
}

const stateLabels: Record<PullRequestSummary['state'], string> = {
  active: 'open',
  draft: 'draft',
  completed: 'merged',
  abandoned: 'closed'
}

const reviewLabels: Record<PullRequestSummary['review'], string> = {
  approved: 'approved',
  waiting: 'changes requested',
  rejected: 'rejected',
  pending: 'review pending'
}

const checkGlyphs = { passed: '', pending: '', failed: '' }

export function pullRequestNumber(
  pull: PullRequestSummary,
  forge: PullRequestStatus['forge']
): string {
  return `${forge === 'azure' ? '!' : '#'}${pull.id}`
}

export function checkCounts(
  pull: PullRequestSummary
): Record<'passed' | 'pending' | 'failed', number> {
  const counts = { passed: 0, pending: 0, failed: 0 }
  for (const check of pull.checks ?? []) counts[check.state]++
  return counts
}

export function pullRequestUnits(
  pull: PullRequestSummary,
  forge: PullRequestStatus['forge']
): PullRequestUnit[] {
  const open = pull.state === 'active' || pull.state === 'draft'
  const tone: PullRequestTone =
    pull.state === 'completed' ? 'success' : pull.state === 'abandoned' ? 'faint' : 'neutral'
  const glyph = pull.state === 'completed' ? '' : ''
  const label = pull.state === 'active' ? '' : ` ${stateLabels[pull.state]}`
  const units: PullRequestUnit[] = [
    { kind: 'pull', tone, glyph, text: `${pullRequestNumber(pull, forge)}${label}` }
  ]
  if (!open) return units

  if (pull.conflicts)
    units.push({ kind: 'conflicts', tone: 'danger', glyph: '', text: 'conflicts' })
  if (pull.review === 'approved')
    units.push({ kind: 'review', tone: 'success', glyph: '', text: 'approved' })
  else if (pull.review !== 'pending')
    units.push({ kind: 'review', tone: 'danger', glyph: '', text: reviewLabels[pull.review] })

  const counts = checkCounts(pull)
  const total = counts.passed + counts.pending + counts.failed
  if (total > 0) {
    const state = counts.failed > 0 ? 'failed' : counts.pending > 0 ? 'pending' : 'passed'
    const more = pull.checksMore ? '+' : ''
    units.push({
      kind: 'checks',
      tone: state === 'failed' ? 'danger' : state === 'pending' ? 'warning' : 'success',
      glyph: checkGlyphs[state],
      text: state === 'passed' ? `${total}${more}` : `${counts[state]}/${total}${more}`
    })
  }
  if (pull.threads || pull.threadsMore)
    units.push({
      kind: 'threads',
      tone: 'warning',
      glyph: '',
      text: `${pull.threads ?? 0}${pull.threadsMore ? '+' : ''}`
    })
  return units
}

export function pullRequestTitle(
  pull: PullRequestSummary,
  forge: PullRequestStatus['forge']
): string {
  const lines = [`${pullRequestNumber(pull, forge)} ${pull.title}`.trim(), stateLabels[pull.state]]
  const open = pull.state === 'active' || pull.state === 'draft'
  if (open) {
    if (pull.conflicts) lines.push('Merge conflicts with the target branch')
    lines.push(reviewLabels[pull.review])
    for (const check of pull.checks ?? []) lines.push(`${check.state} · ${check.name}`)
    if (pull.checksMore) lines.push('More checks than snow reads')
    if (pull.threads)
      lines.push(`${pull.threads} unresolved ${pull.threads === 1 ? 'thread' : 'threads'}`)
    if (pull.threadsMore) lines.push('More review threads than snow reads')
  }
  lines.push('Open the pull request')
  return lines.join('\n')
}

import { ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { worktreeRoot } from './gitCore'

export type CodeHit = { path: string; line: number; text: string }
export type CodeSearchResult =
  { root: string; hits: CodeHit[]; truncated: boolean } | { error: string }

const searchTimeoutMs = 10_000
const maxHits = 1000
const maxTextChars = 240
const identifier = /^(?!\p{N})(?=.*[\p{L}_])[\p{L}\p{N}_$]+$/u
const wordChar = /[\p{L}\p{N}_$]/u

function charBefore(text: string, at: number): string {
  return at >= 2 && /[\uDC00-\uDFFF]/.test(text[at - 1])
    ? text.slice(at - 2, at)
    : (text[at - 1] ?? '')
}

function charAt(text: string, at: number): string {
  const code = text.codePointAt(at)
  return code === undefined ? '' : String.fromCodePoint(code)
}

export function boundedIndex(text: string, word: string): number {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!wordChar.test(charBefore(text, at)) && !wordChar.test(charAt(text, at + word.length)))
      return at
  }
  return -1
}

export function clipText(text: string, word: string): string {
  const trimmed = text.replace(/\r$/, '')
  if (trimmed.length <= maxTextChars) return trimmed
  const bounded = boundedIndex(trimmed, word)
  const at = Math.max(0, bounded === -1 ? trimmed.indexOf(word) : bounded)
  const start = Math.max(0, Math.min(at - maxTextChars / 3, trimmed.length - maxTextChars))
  const end = start + maxTextChars
  return `${start > 0 ? '…' : ''}${trimmed.slice(start, end)}${end < trimmed.length ? '…' : ''}`
}

export function parseGrepRecord(record: string, word: string): CodeHit | null {
  const first = record.indexOf('\0')
  if (first === -1) return null
  const second = record.indexOf('\0', first + 1)
  if (second === -1) return null
  const line = Number(record.slice(first + 1, second))
  if (!Number.isInteger(line) || line < 1) return null
  const text = record.slice(second + 1)
  if (boundedIndex(text, word) === -1) return null
  return { path: record.slice(0, first), line, text: clipText(text, word) }
}

function grep(root: string, word: string, signal: AbortSignal): Promise<CodeSearchResult> {
  return new Promise((resolve) => {
    const args = [
      ...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []),
      '-c',
      'grep.column=false',
      '-c',
      'grep.fallbackToNoIndex=false',
      'grep',
      '-z',
      '-n',
      '-I',
      '-w',
      '-F',
      '--full-name',
      '--no-color',
      '--untracked',
      '-e',
      word,
      '--'
    ]
    const child = spawn('git', args, {
      cwd: root,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      signal,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
    })
    const hits: CodeHit[] = []
    let pending: Buffer = Buffer.alloc(0)
    let truncated = false
    let settled = false
    const finish = (result: CodeSearchResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      truncated = true
      child.kill()
    }, searchTimeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
      let newline = pending.indexOf(10)
      while (newline !== -1) {
        const hit = parseGrepRecord(pending.subarray(0, newline).toString('utf8'), word)
        pending = pending.subarray(newline + 1)
        if (hit) hits.push(hit)
        if (hits.length >= maxHits) {
          truncated = true
          child.kill()
          return
        }
        newline = pending.indexOf(10)
      }
    })
    child.on('error', () =>
      finish({ error: signal.aborted ? 'Search cancelled' : 'git is not available' })
    )
    child.on('close', (code) => {
      if (truncated || code === 0 || code === 1) finish({ root, hits, truncated })
      else finish({ error: `git grep failed in ${root}` })
    })
  })
}

const inFlight = new Map<number, AbortController>()

export function registerCodeSearchHandlers(): void {
  ipcMain.handle(
    'code:search',
    async (event, cwd: string, word: string): Promise<CodeSearchResult> => {
      const sender = event.sender.id
      inFlight.get(sender)?.abort()
      if (typeof cwd !== 'string' || typeof word !== 'string' || !identifier.test(word))
        return { error: 'Not an identifier' }
      const controller = new AbortController()
      inFlight.set(sender, controller)
      try {
        const root = await worktreeRoot(cwd)
        if (controller.signal.aborted) return { error: 'Search cancelled' }
        return root
          ? await grep(root, word, controller.signal)
          : { error: `${cwd} is not in a git repository` }
      } finally {
        if (inFlight.get(sender) === controller) inFlight.delete(sender)
      }
    }
  )
}

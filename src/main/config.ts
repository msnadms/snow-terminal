import { createHash } from 'crypto'
import { BrowserWindow } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), '.config')
  return path.join(base, 'snow')
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2))
  return p
}

function sameText(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

export function samePath(a: string, b: string): boolean {
  const normalize = (p: string): string => path.resolve(p).split(path.sep).join('/')
  return sameText(normalize(a), normalize(b))
}

export function collapseHome(p: string): string {
  const home = path.resolve(os.homedir())
  const resolved = path.resolve(p)
  const slashed = resolved.split(path.sep).join('/')
  if (samePath(resolved, home)) return '~'
  const prefix = home.endsWith(path.sep) ? home : home + path.sep
  if (!sameText(resolved.slice(0, prefix.length), prefix)) return slashed
  return `~/${resolved.slice(prefix.length).split(path.sep).join('/')}`
}

export function fileStamp(file: string): string {
  try {
    const stat = fs.statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return ''
  }
}

function contentHash(file: string): string {
  try {
    return createHash('sha1').update(fs.readFileSync(file)).digest('hex')
  } catch {
    return ''
  }
}

export function stampGate(files: string[] = []): (file: string) => boolean {
  const seen = new Map<string, { stamp: string; hash: string }>()
  const look = (file: string): { stamp: string; hash: string } => {
    const stamp = fileStamp(file)
    return { stamp, hash: stamp ? contentHash(file) : '' }
  }
  for (const file of files) seen.set(file, look(file))
  return (file) => {
    const next = look(file)
    const previous = seen.get(file)
    seen.set(file, next)
    return previous?.stamp !== next.stamp || previous.hash !== next.hash
  }
}

export function writeDefaultConfig(file: string, contents: string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents, { flag: 'wx' })
  } catch {
    return
  }
}

export function broadcast(channel: string, payload?: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send(channel, payload)
  }
}

export function watchConfigFile(file: string, onChange: () => void): () => void {
  const name = path.basename(file)
  let timer: NodeJS.Timeout | null = null
  const stopTimer = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }

  const changed = stampGate([file])

  try {
    const watcher = fs.watch(path.dirname(file), (_event, filename) => {
      if (filename && path.basename(filename) !== name) return
      stopTimer()
      timer = setTimeout(() => {
        timer = null
        if (!changed(file)) return
        onChange()
      }, 120)
    })
    watcher.on('error', () => watcher.close())
    return () => {
      watcher.close()
      stopTimer()
    }
  } catch {
    return stopTimer
  }
}

import { app, BrowserWindow, ipcMain } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { broadcast, expandHome, samePath } from './config'
import { terminalFor } from './agents'
import { log } from './log'
import { runHooks, type HooksResult } from './hooks'
import { presetForDir, type Preset } from './snowconfig'
import { installTheme } from './themeInstall'
import type { ThemeInstallResult } from './themeInstall'

type CommandState = 'ready' | 'install' | 'update' | 'path'

let startupThemeInstall: ThemeInstallResult | null = null
let startupHooks: HooksResult | null = null
let pendingBrowses: BrowseRequest[] = []
let browseSubscribed = false

function positionalArgs(argv: string[], cwd: string): string[] {
  return argv
    .slice(1)
    .filter((value) => !value.startsWith('-'))
    .filter((value) => !samePath(path.resolve(cwd, expandHome(value)), app.getAppPath()))
}

function folderArg(args: string[], cwd: string): string | null {
  const arg = args[0]
  if (!arg) return null
  const dir = path.resolve(cwd, expandHome(arg))
  try {
    if (fs.statSync(dir).isDirectory()) return dir
    log('warn', 'cli', 'not a directory', { arg, dir })
  } catch (err) {
    log('warn', 'cli', 'unreadable path', { arg, dir, error: (err as Error).message })
  }
  return null
}

function presetFor(args: string[], cwd: string): Preset | null {
  const dir = folderArg(args, cwd)
  if (!dir) return null
  const preset = presetForDir(dir, args[1])
  log(preset ? 'info' : 'error', 'cli', 'open folder', { dir, preset: preset?.name ?? null })
  return preset
}

export function browseUrl(arg: string): string | null {
  try {
    const url = new URL(arg)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

export function loggedUrl(arg: string): string {
  const url = browseUrl(arg)
  if (url === null) return arg.split(/[?#]/)[0]
  const parsed = new URL(url)
  return parsed.origin + parsed.pathname
}

export type BrowseRequest = { url: string; split: boolean; terminalId?: number }

type Caller = { binding?: string; owner?: string }

function callerOf(data: unknown): Caller {
  if (!data || typeof data !== 'object') return {}
  const { binding, owner } = data as Record<string, unknown>
  return {
    binding: typeof binding === 'string' ? binding : undefined,
    owner: typeof owner === 'string' ? owner : undefined
  }
}

function callerTerminal(caller: Caller): number | undefined {
  if (!caller.binding || !caller.owner) return undefined
  return terminalFor(caller.binding, caller.owner)
}

function runArgs(
  argv: string[],
  cwd: string,
  retainResult = false,
  caller: Caller = {}
): Preset | null {
  const args = positionalArgs(argv, cwd)
  if (args.length < 2) return presetFor(args, cwd)

  if (args[0] === 'theme') {
    void installTheme(args[1], args[2] ?? null, argv.includes('--force')).then((result) => {
      if (retainResult) startupThemeInstall = result
      broadcast('theme:installed', result)
    })
    return null
  }

  if (args[0] === 'hooks') {
    const result = runHooks(args[1], args[2])
    if (retainResult) startupHooks = result
    broadcast('hooks:changed', result)
    return null
  }

  if (args[0] === 'browse') {
    const url = browseUrl(args[1])
    const split = argv.includes('--split')
    const terminalId = split ? callerTerminal(caller) : undefined
    log(url ? 'info' : 'error', 'cli', url ? 'browse' : 'refused browse url', {
      url: loggedUrl(args[1]),
      split,
      terminalId: terminalId ?? null
    })
    if (!url) return null
    const request: BrowseRequest = { url, split, terminalId }
    if (browseSubscribed) broadcast('cli:browse', request)
    else pendingBrowses.push(request)
    return null
  }

  return presetFor(args, cwd)
}

function focusWindow(): void {
  const window = BrowserWindow.getAllWindows()[0]
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

let launched: { argv: string[]; cwd: string } | null = null
let startupPreset: Preset | null = null

const helpLines = [
  'Usage:',
  ...[
    ['snow', 'open snow'],
    ['snow <folder> [name]', 'open a session there, saving it as a preset'],
    ['snow browse <url> [--split]', 'open an http(s) page in a tab, or beside this session'],
    ['snow theme <url> [name] [--force]', 'install a theme and make it active'],
    ['snow hooks <install|remove>', 'add or remove the agent status hooks'],
    ['snow hooks protection <warn|deny|off>', 'set workspace stash protection'],
    ['snow --help', 'show this help'],
    ['snow --version', 'show the version']
  ].flatMap(([usage, description]) => [`  ${usage}`, `      ${description}`])
]

const versionFlags = ['--version', '-v']
const helpFlags = ['--help', '-h']

export function cliOutput(argv: string[], version: string): string | null {
  const args = argv.slice(1)
  if (args.some((arg) => helpFlags.includes(arg))) return helpLines.join('\n') + '\n'
  if (args.some((arg) => versionFlags.includes(arg))) return `snow ${version}\n`
  return null
}

function printOutput(text: string): void {
  try {
    fs.writeSync(1, text)
  } catch {
    return
  }
}

export function startCli(): boolean {
  const output = cliOutput(process.argv, app.getVersion())
  if (output !== null) {
    printOutput(output)
    return false
  }
  const caller: Caller = {
    binding: process.env.SNOW_AGENT_BINDING,
    owner: process.env.SNOW_AGENT_OWNER
  }
  if (app.isPackaged && !app.requestSingleInstanceLock(caller)) return false

  launched = { argv: process.argv, cwd: process.cwd() }
  app.on('second-instance', (_event, argv, workingDirectory, data) => {
    focusWindow()
    const preset = runArgs(argv, workingDirectory, false, callerOf(data))
    if (preset) broadcast('cli:open', preset)
  })
  return true
}

function commandDir(): string {
  if (process.platform !== 'win32') return path.join(os.homedir(), '.local', 'bin')
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  const aliases = path.join(base, 'Microsoft', 'WindowsApps')
  if (onPath(aliases) && fs.existsSync(aliases)) return aliases
  return path.join(base, 'snow', 'bin')
}

function launcherParts(): string[] {
  const parts = [process.env.APPIMAGE || process.execPath]
  if (!app.isPackaged) parts.push(app.getAppPath())
  return parts
}

export function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function posixShim(forwardSlashes: boolean): string {
  const command = launcherParts()
    .map((part) => shQuote(forwardSlashes ? part.replace(/\\/g, '/') : part))
    .join(' ')
  const help = helpLines.join('\n')
  const version = shQuote(`snow ${app.getVersion()}`)
  return [
    '#!/bin/sh',
    'for arg in "$@"; do',
    '  case "$arg" in',
    `    ${helpFlags.join('|')}) cat <<'EOF'`,
    help,
    'EOF',
    '      exit 0 ;;',
    '  esac',
    'done',
    'for arg in "$@"; do',
    '  case "$arg" in',
    `    ${versionFlags.join('|')}) echo ${version}; exit 0 ;;`,
    '  esac',
    'done',
    `nohup ${command} "$@" >/dev/null 2>&1 &`,
    ''
  ].join('\n')
}

export function cmdEcho(line: string): string {
  return `echo(${line.replace(/[\^&<>|()]/g, '^$&').replace(/%/g, '%%')}`
}

export function cmdShimText(command: string, version: string): string {
  const flagTest = (flag: string, found: string): string =>
    `if not "!snowargs: ${flag} =!"=="!snowargs!" set "snowflag=${found}"`
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'set "snowargs= %* "',
    'setlocal EnableDelayedExpansion',
    'set "snowflag="',
    ...versionFlags.map((flag) => flagTest(flag, 'version')),
    ...helpFlags.map((flag) => flagTest(flag, 'help')),
    'endlocal & set "snowflag=%snowflag%"',
    'if "%snowflag%"=="help" goto help',
    'if "%snowflag%"=="version" goto version',
    `start "" ${command} %*`,
    'exit /b %errorlevel%',
    ':help',
    ...helpLines.map(cmdEcho),
    'exit /b 0',
    ':version',
    cmdEcho(`snow ${version}`),
    'exit /b 0',
    ''
  ].join('\r\n')
}

function cmdShim(): string {
  const command = launcherParts()
    .map((part) => `"${part}"`)
    .join(' ')
  return cmdShimText(command, app.getVersion())
}

function shims(): Record<string, string> {
  if (process.platform !== 'win32') return { snow: posixShim(false) }
  return { 'snow.cmd': cmdShim(), snow: posixShim(true) }
}

function pathDirs(): string[] {
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
}

function onPath(dir: string): boolean {
  return pathDirs().some((entry) => {
    try {
      return samePath(expandHome(entry), dir)
    } catch {
      return false
    }
  })
}

function alreadyOnPath(): boolean {
  const names = process.platform === 'win32' ? ['snow.exe', 'snow.cmd', 'snow.bat'] : ['snow']
  return pathDirs().some((dir) => names.some((name) => fs.existsSync(path.join(dir, name))))
}

function readShim(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function commandState(installed: (string | null)[], wanted: string[], dir: string): CommandState {
  if (installed.every((contents) => contents === null)) return alreadyOnPath() ? 'ready' : 'install'
  if (installed.some((contents, i) => contents !== wanted[i])) return 'update'
  return onPath(dir) ? 'ready' : 'path'
}

function installCommand(): void {
  if (!app.isPackaged) return
  const dir = commandDir()
  const files = Object.entries(shims()).map(([name, contents]) => ({
    file: path.join(dir, name),
    contents
  }))
  const state = commandState(
    files.map(({ file }) => readShim(file)),
    files.map(({ contents }) => contents),
    dir
  )
  if (state === 'ready') return
  if (state === 'path') {
    log('warn', 'cli', 'command not on PATH', { dir })
    return
  }

  try {
    fs.mkdirSync(dir, { recursive: true })
    for (const { file, contents } of files) {
      fs.writeFileSync(file, contents)
      if (process.platform !== 'win32') fs.chmodSync(file, 0o755)
    }
  } catch (err) {
    log('error', 'cli', 'install failed', { dir, error: (err as Error).message })
    return
  }
  log('info', 'cli', state === 'update' ? 'command relinked' : 'command installed', {
    dir,
    onPath: onPath(dir)
  })
}

export function registerCliHandlers(): void {
  if (launched) startupPreset = runArgs(launched.argv, launched.cwd, true)
  launched = null
  installCommand()

  ipcMain.handle('cli:pending', (): Preset | null => {
    const preset = startupPreset
    startupPreset = null
    return preset
  })
  ipcMain.handle('cli:pendingBrowse', (): BrowseRequest[] => {
    const requests = pendingBrowses
    pendingBrowses = []
    browseSubscribed = true
    return requests
  })
  ipcMain.handle('theme:pendingInstall', (): ThemeInstallResult | null => {
    const result = startupThemeInstall
    startupThemeInstall = null
    return result
  })
  ipcMain.handle('hooks:pending', (): HooksResult | null => {
    const result = startupHooks
    startupHooks = null
    return result
  })
}

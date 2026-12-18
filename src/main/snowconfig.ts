import { ipcMain, BrowserWindow, dialog, shell } from 'electron'
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { collapseHome, configDir, expandHome, fileStamp, samePath, stampGate } from './config'
import { log } from './log'

const execFileAsync = promisify(execFile)

export interface Preset {
  name: string
  cwd: string
  default?: boolean
  commands?: string[]
  startupCommand?: string
  splits?: string[]
  paneRatios?: number[]
  hidden?: boolean
}

export interface Layout {
  gitWidth?: number
  gitCollapsed?: boolean
  bottomHeight?: number
  bottomCollapsed?: boolean
  reviewWidth?: number
}

export interface WorktreeSetup {
  repo: string
  copy?: string[]
  run?: string
}

export type CommitAgent = 'claude' | 'codex'
export type WorkflowStashProtection = 'warn' | 'deny' | 'off'

export const commitAgents: CommitAgent[] = ['claude', 'codex']
export const workflowStashProtections: WorkflowStashProtection[] = ['deny', 'warn', 'off']

export interface SnowConfig {
  presets: Preset[]
  name?: string
  startupCommand?: string
  commitAgent?: CommitAgent
  gradients?: boolean
  theme?: string
  tourSeen?: boolean
  hooksPrompted?: boolean
  workflowStashProtection?: WorkflowStashProtection
  keybinds?: Record<string, string>
  layout?: Layout
  workspaceOrder?: string[]
  externalProtocols?: string[]
  worktreeSetup?: WorktreeSetup[]
  reviewsSince?: string
}

export interface SnowconfigResult {
  config: SnowConfig
  path: string
  error: string | null
}

export interface StartupCommandResult extends SnowconfigResult {
  moved?: boolean
}

const defaultConfig: SnowConfig = {
  presets: [{ name: 'home', cwd: '~', default: true }]
}

export function snowconfigPath(): string {
  return path.join(configDir(), '.snowconfig')
}

function validateCommandList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const command = item.trim()
    if (command) result.push(command)
  }
  return result
}

function validateWorkspaceOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const repo = item.trim()
    if (repo && !result.includes(repo)) result.push(repo)
  }
  return result
}

function validateWorkspaceOrderField(raw: unknown, key: string): string[] {
  if (!raw || typeof raw !== 'object') return []
  return validateWorkspaceOrder((raw as Record<string, unknown>)[key])
}

const protocolPattern = /^[a-z][a-z0-9+.-]*:$/

function webOrigin(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.origin === raw ? raw : null
  } catch {
    return null
  }
}

export function externalProtocolEntry(raw: string): string | null {
  const parts = raw.trim().split(/\s+/)
  const protocol = parts[parts.length - 1].toLowerCase()
  if (!protocolPattern.test(protocol)) return null
  if (parts.length === 1) return protocol
  if (parts.length !== 2) return null
  const origin = webOrigin(parts[0])
  return origin ? `${origin} ${protocol}` : null
}

function validateExternalProtocols(raw: unknown, key: string): string[] {
  if (!raw || typeof raw !== 'object') return []
  const value = (raw as Record<string, unknown>)[key]
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const entry = externalProtocolEntry(item)
    if (entry && !result.includes(entry)) result.push(entry)
  }
  return result
}

export function setupPattern(raw: string): string | null {
  const pattern = raw.trim().replaceAll('\\', '/')
  if (!pattern || pattern.startsWith('/') || pattern.startsWith(':')) return null
  if (/^[A-Za-z]:/.test(pattern)) return null
  if (pattern.split('/').includes('..')) return null
  return pattern
}

export function validateWorktreeSetup(raw: unknown, key: string): WorktreeSetup[] {
  if (!raw || typeof raw !== 'object') return []
  const value = (raw as Record<string, unknown>)[key]
  if (!Array.isArray(value)) return []
  const result: WorktreeSetup[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.repo !== 'string' || !o.repo.trim()) continue
    const entry: WorktreeSetup = { repo: o.repo.trim() }
    const copy: string[] = []
    for (const candidate of validateCommandList(o.copy)) {
      const pattern = setupPattern(candidate)
      if (pattern && !copy.includes(pattern)) copy.push(pattern)
    }
    if (copy.length) entry.copy = copy
    if (typeof o.run === 'string' && o.run.trim()) entry.run = o.run.trim()
    if (entry.copy || entry.run) result.push(entry)
  }
  return result
}

function validateRatios(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const result: number[] = []
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item) || item <= 0) return null
    result.push(item)
  }
  return result
}

function validate(raw: unknown): Preset[] {
  if (!raw || typeof raw !== 'object') return []
  const list = (raw as Record<string, unknown>).presets
  if (!Array.isArray(list)) return []
  const result: Preset[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.name !== 'string' || typeof o.cwd !== 'string') continue
    const name = o.name.trim()
    const cwd = o.cwd.trim()
    if (!name || !cwd) continue
    const preset: Preset = { name, cwd }
    if (o.default === true) preset.default = true
    const commands = validateCommandList(o.commands)
    if (commands.length) preset.commands = commands
    if (typeof o.startupCommand === 'string') {
      const startupCommand = o.startupCommand.trim()
      if (startupCommand) preset.startupCommand = startupCommand
    }
    const splits = validateCommandList(o.splits)
    if (splits.length) preset.splits = splits
    const paneRatios = validateRatios(o.paneRatios)
    if (paneRatios) preset.paneRatios = paneRatios
    if (o.hidden === true) preset.hidden = true
    result.push(preset)
  }
  return result
}

function validatePresentString(raw: unknown, key: string): string | null {
  if (!raw || typeof raw !== 'object') return null
  const value = (raw as Record<string, unknown>)[key]
  if (typeof value !== 'string') return null
  return value.trim()
}

function validateStringField(raw: unknown, key: string): string | null {
  return validatePresentString(raw, key) || null
}

function validateCommitAgent(raw: unknown, key: string): CommitAgent | null {
  const value = validatePresentString(raw, key)?.toLowerCase()
  return commitAgents.find((agent) => agent === value) ?? null
}

function validateWorkflowStashProtection(
  raw: unknown,
  key: string
): WorkflowStashProtection | null {
  const value = validatePresentString(raw, key)?.toLowerCase()
  return workflowStashProtections.find((protection) => protection === value) ?? null
}

export const defaultReviewsSince = '6mo'

const reviewAgeUnits: Record<string, (date: Date, n: number) => void> = {
  d: (date, n) => date.setUTCDate(date.getUTCDate() - n),
  w: (date, n) => date.setUTCDate(date.getUTCDate() - 7 * n),
  mo: (date, n) => shiftMonths(date, -n),
  y: (date, n) => shiftMonths(date, -12 * n)
}

function shiftMonths(date: Date, months: number): void {
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, last))
}

export function reviewCutoff(value: string, now: number): Date | null {
  const cutoff = parseReviewCutoff(value, now)
  return cutoff && cutoff.getTime() < now ? cutoff : null
}

function parseReviewCutoff(value: string, now: number): Date | null {
  const trimmed = value.trim().toLowerCase()
  const age = /^(\d+)\s*(d|w|mo|y)$/.exec(trimmed)
  if (age) {
    const date = new Date(now)
    reviewAgeUnits[age[2]](date, Number(age[1]))
    return sinceEpoch(date)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null
  const date = new Date(`${trimmed}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed
    ? null
    : sinceEpoch(date)
}

function sinceEpoch(date: Date): Date {
  return Number.isNaN(date.getTime()) || date.getTime() < 0 ? new Date(0) : date
}

function validateReviewsSince(raw: unknown, key: string): string | null {
  const value = validatePresentString(raw, key)
  return value && reviewCutoff(value, Date.now()) ? value : null
}

function validateBooleanField(raw: unknown, key: string): boolean | null {
  if (!raw || typeof raw !== 'object') return null
  const value = (raw as Record<string, unknown>)[key]
  return typeof value === 'boolean' ? value : null
}

function coerceLayout(value: unknown): Layout {
  const result: Layout = {}
  if (!value || typeof value !== 'object') return result
  const o = value as Record<string, unknown>
  if (typeof o.gitWidth === 'number' && Number.isFinite(o.gitWidth)) result.gitWidth = o.gitWidth
  const gitCollapsed = validateBooleanField(o, 'gitCollapsed')
  if (gitCollapsed !== null) result.gitCollapsed = gitCollapsed
  if (typeof o.bottomHeight === 'number' && Number.isFinite(o.bottomHeight))
    result.bottomHeight = o.bottomHeight
  const bottomCollapsed = validateBooleanField(o, 'bottomCollapsed')
  if (bottomCollapsed !== null) result.bottomCollapsed = bottomCollapsed
  if (typeof o.reviewWidth === 'number' && Number.isFinite(o.reviewWidth))
    result.reviewWidth = o.reviewWidth
  return result
}

function validateLayout(raw: unknown, key: string): Layout | null {
  if (!raw || typeof raw !== 'object') return null
  const result = coerceLayout((raw as Record<string, unknown>)[key])
  return Object.keys(result).length ? result : null
}

function validateKeybinds(raw: unknown, key: string): Record<string, string> | null {
  if (!raw || typeof raw !== 'object') return null
  const value = (raw as Record<string, unknown>)[key]
  if (!value || typeof value !== 'object') return null
  const result: Record<string, string> = {}
  for (const [action, combo] of Object.entries(value as Record<string, unknown>)) {
    if (typeof combo !== 'string') continue
    const trimmed = combo.trim()
    if (trimmed) result[action] = trimmed
  }
  return Object.keys(result).length ? result : null
}

interface RawConfig {
  presets: Preset[]
  name: string | null
  startupCommand: string | null
  commitAgent: CommitAgent | null
  gradients: boolean | null
  theme: string | null
  tourSeen: boolean | null
  hooksPrompted: boolean | null
  workflowStashProtection: WorkflowStashProtection | null
  keybinds: Record<string, string> | null
  layout: Layout | null
  workspaceOrder: string[] | null
  externalProtocols: string[] | null
  worktreeSetup: WorktreeSetup[] | null
  reviewsSince: string | null
  worktreeSetupSource: unknown
  error: string | null
}

function rawConfig(): RawConfig {
  const file = snowconfigPath()
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    return {
      presets: validate(raw),
      name: validateStringField(raw, 'name'),
      startupCommand: validatePresentString(raw, 'startupCommand'),
      commitAgent: validateCommitAgent(raw, 'commitAgent'),
      gradients: validateBooleanField(raw, 'gradients'),
      theme: validateStringField(raw, 'theme'),
      tourSeen: validateBooleanField(raw, 'tourSeen'),
      hooksPrompted: validateBooleanField(raw, 'hooksPrompted'),
      workflowStashProtection: validateWorkflowStashProtection(raw, 'workflowStashProtection'),
      keybinds: validateKeybinds(raw, 'keybinds'),
      layout: validateLayout(raw, 'layout'),
      workspaceOrder: validateWorkspaceOrderField(raw, 'workspaceOrder'),
      externalProtocols: validateExternalProtocols(raw, 'externalProtocols'),
      worktreeSetup: validateWorktreeSetup(raw, 'worktreeSetup'),
      reviewsSince: validateReviewsSince(raw, 'reviewsSince'),
      worktreeSetupSource:
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>).worktreeSetup : undefined,
      error: null
    }
  } catch (err) {
    const e = err as NodeJS.ErrnoException
    if (e.code === 'ENOENT')
      return {
        presets: validate(defaultConfig),
        name: null,
        startupCommand: null,
        commitAgent: null,
        gradients: null,
        theme: null,
        tourSeen: null,
        hooksPrompted: null,
        workflowStashProtection: null,
        keybinds: null,
        layout: null,
        workspaceOrder: null,
        externalProtocols: null,
        worktreeSetup: null,
        reviewsSince: null,
        worktreeSetupSource: undefined,
        error: null
      }
    return {
      presets: [],
      name: null,
      startupCommand: null,
      commitAgent: null,
      gradients: null,
      theme: null,
      tourSeen: null,
      hooksPrompted: null,
      workflowStashProtection: null,
      keybinds: null,
      layout: null,
      workspaceOrder: null,
      externalProtocols: null,
      worktreeSetup: null,
      reviewsSince: null,
      worktreeSetupSource: undefined,
      error: e.message
    }
  }
}

function readSnowconfig(): SnowconfigResult {
  const file = snowconfigPath()
  const {
    presets,
    name,
    startupCommand,
    commitAgent,
    gradients,
    theme,
    tourSeen,
    hooksPrompted,
    workflowStashProtection,
    keybinds,
    layout,
    workspaceOrder,
    externalProtocols,
    worktreeSetup,
    reviewsSince,
    error
  } = rawConfig()
  return {
    config: {
      presets: presets.map((p) => ({ ...p, cwd: expandHome(p.cwd) })),
      ...(name ? { name } : {}),
      ...(startupCommand !== null ? { startupCommand } : {}),
      ...(commitAgent ? { commitAgent } : {}),
      ...(gradients !== null ? { gradients } : {}),
      ...(theme ? { theme } : {}),
      ...(tourSeen !== null ? { tourSeen } : {}),
      ...(hooksPrompted !== null ? { hooksPrompted } : {}),
      ...(workflowStashProtection ? { workflowStashProtection } : {}),
      ...(keybinds ? { keybinds } : {}),
      ...(layout ? { layout } : {}),
      ...(workspaceOrder?.length ? { workspaceOrder } : {}),
      ...(externalProtocols?.length ? { externalProtocols } : {}),
      ...(worktreeSetup?.length ? { worktreeSetup } : {}),
      ...(reviewsSince ? { reviewsSince } : {})
    },
    path: file,
    error
  }
}

export function presetDirs(): string[] {
  return rawConfig().presets.map((preset) => expandHome(preset.cwd))
}

export function activeThemeName(): string {
  return rawConfig().theme ?? 'theme'
}

export function activeCommitAgent(): CommitAgent {
  return rawConfig().commitAgent ?? 'claude'
}

export function activeReviewCutoff(now = Date.now()): Date {
  const since = rawConfig().reviewsSince ?? defaultReviewsSince
  return reviewCutoff(since, now) ?? (reviewCutoff(defaultReviewsSince, now) as Date)
}

export function activeWorkflowStashProtection(): WorkflowStashProtection {
  return rawConfig().workflowStashProtection ?? 'deny'
}

export function worktreeSetupFor(repo: string): WorktreeSetup | null {
  const { worktreeSetup } = rawConfig()
  return worktreeSetup?.find((entry) => samePath(expandHome(entry.repo), repo)) ?? null
}

export interface WorktreeSetupEdit {
  copy: string[]
  run: string
}

export function cleanSetupEdit(edit: WorktreeSetupEdit): {
  copy: string[]
  run: string
  rejected: string[]
} {
  const copy: string[] = []
  const rejected: string[] = []
  for (const candidate of validateCommandList(edit?.copy)) {
    const pattern = setupPattern(candidate)
    if (!pattern) rejected.push(candidate)
    else if (!copy.includes(pattern)) copy.push(pattern)
  }
  return { copy, run: typeof edit?.run === 'string' ? edit.run.trim() : '', rejected }
}

const notASetupList = '"worktreeSetup" in .snowconfig is not a list. Fix it by hand first.'

function setupEntryFor(repo: string): (item: unknown) => item is Record<string, unknown> {
  return (item: unknown): item is Record<string, unknown> => {
    if (!item || typeof item !== 'object') return false
    const value = (item as Record<string, unknown>).repo
    return typeof value === 'string' && samePath(expandHome(value.trim()), repo)
  }
}

export function refusedSetupPatterns(source: unknown, repo: string): string[] {
  if (!Array.isArray(source)) return []
  const entry = source.find(setupEntryFor(repo))
  if (!entry) return []
  const refused: string[] = []
  for (const candidate of validateCommandList(entry.copy)) {
    if (!setupPattern(candidate) && !refused.includes(candidate)) refused.push(candidate)
  }
  return refused
}

export function withSetupEntry(
  source: unknown,
  repo: string,
  setup: { copy: string[]; run: string }
): unknown[] | null {
  if (source !== undefined && !Array.isArray(source)) return null
  const entries: unknown[] = source ?? []
  const matches = setupEntryFor(repo)
  const at = entries.findIndex(matches)
  const kept = entries.filter((_, index) => index !== at)
  if (!setup.copy.length && !setup.run) return kept
  const previous = at === -1 ? null : (entries[at] as Record<string, unknown>)
  const entry: Record<string, unknown> = previous ? { ...previous } : { repo: collapseHome(repo) }
  delete entry.copy
  delete entry.run
  if (setup.copy.length) entry.copy = setup.copy
  if (setup.run) entry.run = setup.run
  kept.splice(at === -1 ? kept.length : at, 0, entry)
  return kept
}

export interface WorktreeSetupRead {
  setup: WorktreeSetup | null
  rejected: string[]
  error?: string
}

export function readWorktreeSetup(repo: string): WorktreeSetupRead {
  const { worktreeSetup, worktreeSetupSource, error } = rawConfig()
  if (error) return { setup: null, rejected: [], error }
  if (worktreeSetupSource !== undefined && !Array.isArray(worktreeSetupSource))
    return { setup: null, rejected: [], error: notASetupList }
  return {
    setup: worktreeSetup?.find((entry) => samePath(expandHome(entry.repo), repo)) ?? null,
    rejected: refusedSetupPatterns(worktreeSetupSource, repo)
  }
}

export function setWorktreeSetup(
  repo: string,
  setup: { copy: string[]; run: string }
): SnowconfigResult {
  let notList = false
  const result = mutateConfig((cfg) => {
    const next = withSetupEntry(cfg.worktreeSetupSource, repo, setup)
    if (!next) {
      notList = true
      return false
    }
    if (JSON.stringify(next) === JSON.stringify(cfg.worktreeSetupSource ?? [])) return false
    cfg.worktreeSetupSource = next.length ? next : undefined
    return true
  })
  return notList ? { ...result, error: notASetupList } : result
}

let approvedCache: { stamp: string; entries: string[] } | null = null

function approvedEntries(): string[] {
  const stamp = fileStamp(snowconfigPath())
  if (approvedCache?.stamp !== stamp) {
    approvedCache = { stamp, entries: rawConfig().externalProtocols ?? [] }
  }
  return approvedCache.entries
}

export function externalProtocolApproved(origin: string, protocol: string): boolean {
  const entries = approvedEntries()
  return entries.includes(protocol) || entries.includes(`${origin} ${protocol}`)
}

function writeConfig(next: Omit<RawConfig, 'error'>): SnowconfigResult {
  const file = snowconfigPath()
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const data: SnowConfig = { presets: next.presets }
    if (next.name) data.name = next.name
    if (next.startupCommand !== null) data.startupCommand = next.startupCommand
    if (next.commitAgent) data.commitAgent = next.commitAgent
    if (next.gradients !== null) data.gradients = next.gradients
    if (next.theme) data.theme = next.theme
    if (next.tourSeen !== null) data.tourSeen = next.tourSeen
    if (next.hooksPrompted !== null) data.hooksPrompted = next.hooksPrompted
    if (next.workflowStashProtection) data.workflowStashProtection = next.workflowStashProtection
    if (next.keybinds) data.keybinds = next.keybinds
    if (next.layout) data.layout = next.layout
    if (next.workspaceOrder?.length) data.workspaceOrder = next.workspaceOrder
    if (next.externalProtocols?.length) data.externalProtocols = next.externalProtocols
    if (next.reviewsSince) data.reviewsSince = next.reviewsSince
    if (next.worktreeSetupSource !== undefined)
      data.worktreeSetup = next.worktreeSetupSource as WorktreeSetup[]
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
  } catch (err) {
    return { config: { presets: [] }, path: file, error: (err as Error).message }
  }
  return readSnowconfig()
}

function mutateConfig(mutate: (cfg: Omit<RawConfig, 'error'>) => boolean): SnowconfigResult {
  const {
    presets,
    name,
    startupCommand,
    commitAgent,
    gradients,
    theme,
    tourSeen,
    hooksPrompted,
    workflowStashProtection,
    keybinds,
    layout,
    workspaceOrder,
    externalProtocols,
    worktreeSetup,
    reviewsSince,
    worktreeSetupSource,
    error
  } = rawConfig()
  if (error) return readSnowconfig()
  const cfg = {
    presets,
    name,
    startupCommand,
    commitAgent,
    gradients,
    theme,
    tourSeen,
    hooksPrompted,
    workflowStashProtection,
    keybinds,
    layout,
    workspaceOrder,
    externalProtocols,
    worktreeSetup,
    reviewsSince,
    worktreeSetupSource
  }
  if (!mutate(cfg)) return readSnowconfig()
  return writeConfig(cfg)
}

export function setActiveTheme(name: string): SnowconfigResult {
  return mutateConfig((cfg) => {
    cfg.theme = name || null
    return true
  })
}

export function setWorkflowStashProtection(protection: WorkflowStashProtection): SnowconfigResult {
  return mutateConfig((cfg) => {
    cfg.workflowStashProtection = protection
    return true
  })
}

export function approveExternalProtocol(origin: string, protocol: string): SnowconfigResult {
  return mutateConfig((cfg) => {
    const current = cfg.externalProtocols ?? []
    const entry = externalProtocolEntry(`${origin} ${protocol}`)
    if (!entry || current.includes(entry)) return false
    cfg.externalProtocols = [...current, entry]
    return true
  })
}

export function presetForDir(dir: string, startupCommand?: string): Preset | null {
  const { presets, error } = rawConfig()
  if (error) return null
  const existing = presets.find((p) => samePath(expandHome(p.cwd), dir))
  if (existing) return { ...existing, cwd: expandHome(existing.cwd) }
  const base = path.basename(dir) || dir
  let name = base
  for (let n = 2; presets.some((p) => p.name === name); n++) name = `${base}-${n}`
  const preset: Preset = { name, cwd: collapseHome(dir) }
  if (startupCommand) preset.startupCommand = startupCommand
  const result = mutateConfig((cfg) => {
    cfg.presets.push(preset)
    return true
  })
  return result.error ? null : { ...preset, cwd: dir }
}

async function runName(file: string, args: string[], cwd?: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(file, args, { windowsHide: true, cwd })
    const value = stdout.trim()
    return value && value !== 'null' ? value : null
  } catch {
    return null
  }
}

async function githubName(): Promise<string | null> {
  const fromGh = await runName('gh', ['api', 'user', '--jq', '.name'])
  if (fromGh) return fromGh.split(' ')[0]
  return runName('git', ['config', 'user.name'], os.homedir())
}

async function seedName(): Promise<void> {
  if (rawConfig().name) return
  const resolved = await githubName()
  if (!resolved) return
  mutateConfig((cfg) => {
    if (cfg.name) return false
    cfg.name = resolved
    return true
  })
}

function writeDefaultSnowconfig(): void {
  const file = snowconfigPath()
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(defaultConfig, null, 2)}\n`, { flag: 'wx' })
  } catch {
    return
  }
}

let watcher: fs.FSWatcher | null = null
let timer: NodeJS.Timeout | null = null

function watchSnowconfig(): void {
  const file = snowconfigPath()
  const name = path.basename(file)
  const changed = stampGate([file])
  try {
    const fsWatcher = fs.watch(path.dirname(file), (_event, filename) => {
      if (filename && path.basename(filename) !== name) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        if (!changed(file)) return
        const result = readSnowconfig()
        log(result.error ? 'error' : 'info', 'snowconfig', 'reloaded', {
          path: result.path,
          error: result.error
        })
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.webContents.isDestroyed())
            window.webContents.send('snowconfig:changed', result)
        }
      }, 120)
    })
    fsWatcher.on('error', () => fsWatcher.close())
    watcher = fsWatcher
  } catch {
    watcher = null
  }
}

export function disposeSnowconfigWatcher(): void {
  watcher?.close()
  watcher = null
  if (timer) clearTimeout(timer)
  timer = null
}

export function registerSnowconfigHandlers(): void {
  writeDefaultSnowconfig()
  watchSnowconfig()
  void seedName()
  ipcMain.handle('snowconfig:get', (): SnowconfigResult => readSnowconfig())
  ipcMain.handle(
    'snowconfig:addPreset',
    (
      _e,
      preset: { name: string; cwd: string; startupCommand?: string; hidden?: boolean }
    ): SnowconfigResult => {
      const name = String(preset?.name ?? '').trim()
      const cwd = String(preset?.cwd ?? '').trim()
      const startupCommand = String(preset?.startupCommand ?? '').trim()
      const hidden = preset?.hidden === true
      if (!name || !cwd) return readSnowconfig()
      return mutateConfig((cfg) => {
        const entry: Preset = { name, cwd }
        if (startupCommand) entry.startupCommand = startupCommand
        if (hidden) entry.hidden = true
        cfg.presets.push(entry)
        return true
      })
    }
  )
  ipcMain.handle('snowconfig:setDefault', (_e, index: number): SnowconfigResult =>
    mutateConfig((cfg) => {
      cfg.presets.forEach((p, i) => {
        if (i === index) p.default = true
        else delete p.default
      })
      return true
    })
  )
  ipcMain.handle('snowconfig:removePreset', (_e, index: number): SnowconfigResult =>
    mutateConfig((cfg) => {
      if (!Number.isInteger(index) || index < 0 || index >= cfg.presets.length) return false
      cfg.presets.splice(index, 1)
      return true
    })
  )
  ipcMain.handle(
    'snowconfig:addCommand',
    (_e, presetIndex: number, command: string): SnowconfigResult => {
      const trimmed = String(command ?? '').trim()
      if (!trimmed) return readSnowconfig()
      return mutateConfig((cfg) => {
        const preset = cfg.presets[presetIndex]
        if (!preset) return false
        preset.commands = [...(preset.commands ?? []), trimmed]
        return true
      })
    }
  )
  ipcMain.handle(
    'snowconfig:removeCommand',
    (_e, presetIndex: number, index: number): SnowconfigResult =>
      mutateConfig((cfg) => {
        const preset = cfg.presets[presetIndex]
        if (!preset || !preset.commands) return false
        if (!Number.isInteger(index) || index < 0 || index >= preset.commands.length) return false
        preset.commands.splice(index, 1)
        if (preset.commands.length === 0) delete preset.commands
        return true
      })
  )
  ipcMain.handle(
    'snowconfig:addSplit',
    (_e, presetIndex: number, name: string): SnowconfigResult => {
      const trimmed = String(name ?? '').trim()
      if (!trimmed) return readSnowconfig()
      return mutateConfig((cfg) => {
        const preset = cfg.presets[presetIndex]
        if (!preset) return false
        preset.splits = [...(preset.splits ?? []), trimmed]
        delete preset.paneRatios
        return true
      })
    }
  )
  ipcMain.handle('snowconfig:removeSplit', (_e, presetIndex: number): SnowconfigResult =>
    mutateConfig((cfg) => {
      const preset = cfg.presets[presetIndex]
      if (!preset || !preset.splits || preset.splits.length === 0) return false
      preset.splits.pop()
      if (preset.splits.length === 0) delete preset.splits
      delete preset.paneRatios
      return true
    })
  )
  ipcMain.handle(
    'snowconfig:setPaneRatios',
    (_e, presetIndex: number, ratios: number[]): SnowconfigResult =>
      mutateConfig((cfg) => {
        const preset = cfg.presets[presetIndex]
        if (!preset) return false
        const next = validateRatios(ratios)
        if (!next) return false
        const prev = preset.paneRatios
        if (prev && prev.length === next.length && prev.every((v, i) => v === next[i])) return false
        preset.paneRatios = next
        return true
      })
  )
  ipcMain.handle(
    'snowconfig:setStartupCommand',
    (_e, presetIndex: number, name: string, cwd: string, command: string): StartupCommandResult => {
      let moved = false
      const result = mutateConfig((cfg) => {
        const preset = cfg.presets[presetIndex]
        if (!preset || preset.name !== name || !samePath(expandHome(preset.cwd), cwd)) {
          moved = true
          return false
        }
        const trimmed = String(command ?? '').trim()
        if (trimmed) preset.startupCommand = trimmed
        else delete preset.startupCommand
        return true
      })
      return moved && !result.error ? { ...result, moved: true } : result
    }
  )
  ipcMain.handle('snowconfig:setTheme', (_e, theme: string): SnowconfigResult =>
    setActiveTheme(String(theme ?? '').trim())
  )
  ipcMain.handle('snowconfig:setTourSeen', (): SnowconfigResult =>
    mutateConfig((cfg) => {
      cfg.tourSeen = true
      return true
    })
  )
  ipcMain.handle('snowconfig:setHooksPrompted', (): SnowconfigResult =>
    mutateConfig((cfg) => {
      cfg.hooksPrompted = true
      return true
    })
  )
  ipcMain.handle(
    'snowconfig:setWorkflowStashProtection',
    (_e, protection: WorkflowStashProtection): SnowconfigResult => {
      const value = workflowStashProtections.find((candidate) => candidate === protection)
      return value ? setWorkflowStashProtection(value) : readSnowconfig()
    }
  )
  ipcMain.handle('snowconfig:setLayout', (_e, patch: Partial<Layout>): SnowconfigResult =>
    mutateConfig((cfg) => {
      const next: Layout = { ...(cfg.layout ?? {}), ...coerceLayout(patch) }
      cfg.layout = Object.keys(next).length ? next : null
      return true
    })
  )
  ipcMain.handle('snowconfig:setWorkspaceOrder', (_e, order: string[]): SnowconfigResult =>
    mutateConfig((cfg) => {
      const next = validateWorkspaceOrder(order)
      const previous = cfg.workspaceOrder ?? []
      if (previous.length === next.length && previous.every((repo, index) => repo === next[index]))
        return false
      cfg.workspaceOrder = next.length ? next : null
      return true
    })
  )
  ipcMain.handle('snowconfig:chooseDir', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow()
    const result = await (win
      ? dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : dialog.showOpenDialog({ properties: ['openDirectory'] }))
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
  ipcMain.handle('snowconfig:openConfigDir', (): Promise<string> => shell.openPath(configDir()))
}

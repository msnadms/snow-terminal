import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import type {
  CommitIgnored,
  GitBlameResult,
  GitBranchBase,
  GitBranches,
  GitCheckoutResult,
  GitCommitDetail,
  GitCommitMessageResult,
  GitCommitResult,
  GitFileResult,
  GitLog,
  GitPullRequestResult,
  GitRangeDiff,
  GitRepo,
  GitReviewDiff,
  GitStatus,
  GitSyncDefaultResult,
  GitSyncResult,
  GitUndoResult,
  GitUpdateDefaultResult,
  GitWorkingDiff
} from '../main/gitTypes'
import type { BrowserBounds, BrowserState } from '../main/browser'
import type { WorkflowList, WorkflowOverview, WorkflowResult } from '../main/workflowTypes'
import type { PullRequestStatus } from '../main/pullRequestTypes'
import type { ReviewQueueResult, ReviewReload, ReviewSeenMap } from '../main/reviewTypes'
import type { ThemeResult } from '../main/theme'
import type { ThemeInstallResult } from '../main/themeInstall'
import type { AgentsResult } from '../main/agents'
import type { BrowseRequest } from '../main/cli'
import type { HooksResult, HooksState } from '../main/hooks'
import type { SnowignoreResult } from '../main/snowignore'
import type { DirListing, SearchResult } from '../main/files'
import type { CodeSearchResult } from '../main/codeSearch'
import type { Editor, EditorAvailability } from '../main/editors'
import type { ProjectShape } from '../main/projects'
import type {
  SnowconfigResult,
  StartupCommandResult,
  Layout,
  Preset,
  WorktreeSetupEdit
} from '../main/snowconfig'
import type { WorktreeSetupSaved, WorktreeSetupState } from '../main/worktreeSetup'

function idDispatcher<P extends { id: number }>(
  channel: string
): (id: number | null, callback: (payload: P) => void) => () => void {
  const byId = new Map<number, Set<(payload: P) => void>>()
  const wild = new Set<(payload: P) => void>()
  let attached = false

  const listener = (_e: IpcRendererEvent, payload: P): void => {
    const set = byId.get(payload.id)
    if (set) for (const cb of [...set]) cb(payload)
    if (wild.size) for (const cb of [...wild]) cb(payload)
  }

  return (id, callback) => {
    if (!attached) {
      ipcRenderer.on(channel, listener)
      attached = true
    }
    if (id === null) {
      wild.add(callback)
      return () => wild.delete(callback)
    }
    let set = byId.get(id)
    if (!set) {
      set = new Set()
      byId.set(id, set)
    }
    set.add(callback)
    return () => {
      const current = byId.get(id)
      if (!current) return
      current.delete(callback)
      if (current.size === 0) byId.delete(id)
    }
  }
}

const onPtyData = idDispatcher<{ id: number; data: string }>('pty:data')
const onPtyExit = idDispatcher<{ id: number; exitCode: number }>('pty:exit')
const onBrowserState = idDispatcher<BrowserState>('browser:state')

const terminal = {
  spawn: (
    transportId: number,
    cols: number,
    rows: number,
    cwd?: string,
    startupCommand?: string,
    ownerId?: number
  ): void => {
    ipcRenderer.send('pty:spawn', { id: transportId, cols, rows, cwd, startupCommand, ownerId })
  },
  write: (id: number, data: string): void => {
    ipcRenderer.send('pty:write', { id, data })
  },
  resize: (id: number, cols: number, rows: number): void => {
    ipcRenderer.send('pty:resize', { id, cols, rows })
  },
  kill: (id: number): void => {
    ipcRenderer.send('pty:kill', { id })
  },
  onData: (id: number, callback: (data: string) => void): (() => void) =>
    onPtyData(id, (payload) => callback(payload.data)),
  onExit: (id: number | null, callback: (id: number, exitCode: number) => void): (() => void) =>
    onPtyExit(id, (payload) => callback(payload.id, payload.exitCode))
}

const browser = {
  create: (id: number, url: string): void => {
    ipcRenderer.send('browser:create', { id, url })
  },
  setBounds: (id: number, bounds: BrowserBounds, visible: boolean): void => {
    ipcRenderer.send('browser:setBounds', { id, bounds, visible })
  },
  navigate: (id: number, url: string): void => {
    ipcRenderer.send('browser:navigate', { id, url })
  },
  goBack: (id: number): void => {
    ipcRenderer.send('browser:goBack', { id })
  },
  goForward: (id: number): void => {
    ipcRenderer.send('browser:goForward', { id })
  },
  reload: (id: number): void => {
    ipcRenderer.send('browser:reload', { id })
  },
  stop: (id: number): void => {
    ipcRenderer.send('browser:stop', { id })
  },
  destroy: (id: number): void => {
    ipcRenderer.send('browser:destroy', { id })
  },
  scanLocalhost: (): Promise<number[]> => ipcRenderer.invoke('localhost:scan'),
  onState: (id: number, callback: (state: BrowserState) => void): (() => void) =>
    onBrowserState(id, callback)
}

const git = {
  isRepo: (cwd?: string): Promise<boolean> => ipcRenderer.invoke('git:isRepo', cwd),
  blame: (cwd: string | undefined, rev: string, filePath: string): Promise<GitBlameResult> =>
    ipcRenderer.invoke('git:blame', cwd, rev, filePath),
  discover: (cwd?: string): Promise<GitRepo[]> => ipcRenderer.invoke('git:discover', cwd),
  workspace: (cwd?: string): Promise<GitRepo | null> => ipcRenderer.invoke('git:workspace', cwd),
  mainRoot: (cwd?: string): Promise<string | null> => ipcRenderer.invoke('git:mainRoot', cwd),
  log: (cwd?: string, maxCount?: number): Promise<GitLog> =>
    ipcRenderer.invoke('git:log', cwd, maxCount),
  show: (cwd: string | undefined, hash: string): Promise<GitCommitDetail> =>
    ipcRenderer.invoke('git:show', cwd, hash),
  diff: (cwd?: string): Promise<GitWorkingDiff> => ipcRenderer.invoke('git:diff', cwd),
  reviewDiff: (cwd?: string): Promise<GitReviewDiff> => ipcRenderer.invoke('git:reviewDiff', cwd),
  turnDiff: (cwd: string, base: string, end?: string): Promise<GitWorkingDiff | null> =>
    ipcRenderer.invoke('git:turnDiff', cwd, base, end),
  rangeDiff: (cwd: string, base: string | null, head: string): Promise<GitRangeDiff> =>
    ipcRenderer.invoke('git:rangeDiff', cwd, base, head),
  branchBase: (cwd: string): Promise<GitBranchBase | null> =>
    ipcRenderer.invoke('git:branchBase', cwd),
  status: (cwd?: string): Promise<GitStatus> => ipcRenderer.invoke('git:status', cwd),
  branches: (cwd?: string): Promise<GitBranches> => ipcRenderer.invoke('git:branches', cwd),
  defaultBranch: (cwd?: string): Promise<string | null> =>
    ipcRenderer.invoke('git:defaultBranch', cwd),
  checkout: (cwd: string | undefined, branch: string): Promise<GitCheckoutResult> =>
    ipcRenderer.invoke('git:checkout', cwd, branch),
  checkoutRemote: (cwd: string | undefined, ref: string): Promise<GitCheckoutResult> =>
    ipcRenderer.invoke('git:checkoutRemote', cwd, ref),
  parkPreview: (cwd?: string): Promise<{ branch: string; files: number } | null> =>
    ipcRenderer.invoke('git:parkPreview', cwd),
  createBranch: (
    cwd: string | undefined,
    branch: string,
    carry: boolean
  ): Promise<GitCheckoutResult> => ipcRenderer.invoke('git:createBranch', cwd, branch, carry),
  commit: (
    cwd: string | undefined,
    message: string,
    ignored?: CommitIgnored
  ): Promise<GitCommitResult> => ipcRenderer.invoke('git:commit', cwd, message, ignored),
  generateCommitMessage: (cwd?: string): Promise<GitCommitMessageResult> =>
    ipcRenderer.invoke('git:generateCommitMessage', cwd),
  stageFile: (
    cwd: string | undefined,
    filePath: string,
    oldPath?: string | null
  ): Promise<GitFileResult> => ipcRenderer.invoke('git:stageFile', cwd, filePath, oldPath),
  unstageFile: (
    cwd: string | undefined,
    filePath: string,
    oldPath?: string | null
  ): Promise<GitFileResult> => ipcRenderer.invoke('git:unstageFile', cwd, filePath, oldPath),
  revertFile: (
    cwd: string | undefined,
    filePath: string,
    oldPath?: string | null
  ): Promise<GitFileResult> => ipcRenderer.invoke('git:revertFile', cwd, filePath, oldPath),
  syncDefault: (cwd?: string): Promise<GitSyncDefaultResult> =>
    ipcRenderer.invoke('git:syncDefault', cwd),
  updateFromDefault: (cwd?: string): Promise<GitUpdateDefaultResult> =>
    ipcRenderer.invoke('git:updateFromDefault', cwd),
  sync: (cwd?: string): Promise<GitSyncResult> => ipcRenderer.invoke('git:sync', cwd),
  undoCommit: (cwd?: string): Promise<GitUndoResult> => ipcRenderer.invoke('git:undoCommit', cwd),
  openPullRequest: (cwd?: string): Promise<GitPullRequestResult> =>
    ipcRenderer.invoke('git:openPullRequest', cwd),
  watch: (cwd?: string): Promise<void> => ipcRenderer.invoke('git:watch', cwd),
  unwatch: (cwd?: string): Promise<void> => ipcRenderer.invoke('git:unwatch', cwd),
  onChanged: (callback: (cwd: string | null) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, cwd: string | null): void => callback(cwd)
    ipcRenderer.on('git:changed', listener)
    return () => ipcRenderer.removeListener('git:changed', listener)
  },
  watchRepos: (cwd?: string): Promise<void> => ipcRenderer.invoke('git:watchRepos', cwd),
  unwatchRepos: (cwd?: string): Promise<void> => ipcRenderer.invoke('git:unwatchRepos', cwd),
  onReposChanged: (callback: (cwd: string | null) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, cwd: string | null): void => callback(cwd)
    ipcRenderer.on('git:reposChanged', listener)
    return () => ipcRenderer.removeListener('git:reposChanged', listener)
  }
}

const files = {
  list: (dir: string): Promise<DirListing> => ipcRenderer.invoke('files:list', dir),
  search: (root: string, query: string): Promise<SearchResult> =>
    ipcRenderer.invoke('files:search', root, query),
  watch: (dir: string): Promise<void> => ipcRenderer.invoke('files:watch', dir),
  unwatch: (dir: string): Promise<void> => ipcRenderer.invoke('files:unwatch', dir),
  onChanged: (callback: (dir: string, names: string[] | null) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, dir: string, names: string[] | null): void =>
      callback(dir, names)
    ipcRenderer.on('files:changed', listener)
    return () => ipcRenderer.removeListener('files:changed', listener)
  }
}

const code = {
  search: (root: string, word: string): Promise<CodeSearchResult> =>
    ipcRenderer.invoke('code:search', root, word)
}

const project = {
  describe: (cwd: string): Promise<ProjectShape> => ipcRenderer.invoke('project:describe', cwd)
}

const editor = {
  available: (): Promise<EditorAvailability> => ipcRenderer.invoke('editor:available'),
  open: (editor: Editor, cwd: string, path: string, line?: number): Promise<void> =>
    ipcRenderer.invoke('editor:open', editor, cwd, path, line)
}

const workflow = {
  list: (cwd?: string, detail?: boolean): Promise<WorkflowList> =>
    ipcRenderer.invoke('workflow:list', cwd, detail),
  overview: (detail?: boolean, directories?: string[]): Promise<WorkflowOverview> =>
    ipcRenderer.invoke('workflow:overview', detail, directories),
  register: (cwd: string | undefined, branch?: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:register', cwd, branch),
  unregister: (cwd: string | undefined, branch: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:unregister', cwd, branch),
  switch: (cwd: string | undefined, branch: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:switch', cwd, branch),
  create: (cwd: string | undefined, branch: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:create', cwd, branch),
  promote: (cwd: string | undefined, branch: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:promote', cwd, branch),
  demote: (cwd: string | undefined, branch: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:demote', cwd, branch),
  removeWorktree: (cwd: string | undefined, directory: string): Promise<WorkflowResult> =>
    ipcRenderer.invoke('workflow:removeWorktree', cwd, directory),
  prune: (cwd?: string): Promise<WorkflowResult> => ipcRenderer.invoke('workflow:prune', cwd),
  onChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('workflow:changed', listener)
    return () => ipcRenderer.removeListener('workflow:changed', listener)
  }
}

const pullRequests = {
  status: (cwd: string, branches: string[], force = false): Promise<PullRequestStatus> =>
    ipcRenderer.invoke('pr:status', cwd, branches, force)
}

const reviews = {
  list: (reload: ReviewReload = 'cached'): Promise<ReviewQueueResult> =>
    ipcRenderer.invoke('reviews:list', reload),
  seen: (): Promise<ReviewSeenMap> => ipcRenderer.invoke('reviews:seen'),
  markSeen: (key: string, headSha: string): Promise<void> =>
    ipcRenderer.invoke('reviews:markSeen', key, headSha),
  onSeenChanged: (callback: (seen: ReviewSeenMap) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, seen: ReviewSeenMap): void => callback(seen)
    ipcRenderer.on('reviews:seenChanged', listener)
    return () => ipcRenderer.removeListener('reviews:seenChanged', listener)
  }
}

const theme = {
  get: (): Promise<ThemeResult> => ipcRenderer.invoke('theme:get'),
  list: (): Promise<string[]> => ipcRenderer.invoke('theme:list'),
  pendingInstall: (): Promise<ThemeInstallResult | null> =>
    ipcRenderer.invoke('theme:pendingInstall'),
  onChanged: (callback: (result: ThemeResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: ThemeResult): void => callback(result)
    ipcRenderer.on('theme:changed', listener)
    return () => ipcRenderer.removeListener('theme:changed', listener)
  },
  onInstalled: (callback: (result: ThemeInstallResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: ThemeInstallResult): void => callback(result)
    ipcRenderer.on('theme:installed', listener)
    return () => ipcRenderer.removeListener('theme:installed', listener)
  }
}

const snowignore = {
  get: (): Promise<SnowignoreResult> => ipcRenderer.invoke('snowignore:get'),
  onChanged: (callback: (result: SnowignoreResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: SnowignoreResult): void => callback(result)
    ipcRenderer.on('snowignore:changed', listener)
    return () => ipcRenderer.removeListener('snowignore:changed', listener)
  }
}

const snowconfig = {
  get: (): Promise<SnowconfigResult> => ipcRenderer.invoke('snowconfig:get'),
  addPreset: (preset: {
    name: string
    cwd: string
    startupCommand?: string
    hidden?: boolean
  }): Promise<SnowconfigResult> => ipcRenderer.invoke('snowconfig:addPreset', preset),
  setDefault: (index: number): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setDefault', index),
  removePreset: (index: number): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:removePreset', index),
  addCommand: (presetIndex: number, command: string): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:addCommand', presetIndex, command),
  removeCommand: (presetIndex: number, index: number): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:removeCommand', presetIndex, index),
  setStartupCommand: (
    presetIndex: number,
    name: string,
    cwd: string,
    command: string
  ): Promise<StartupCommandResult> =>
    ipcRenderer.invoke('snowconfig:setStartupCommand', presetIndex, name, cwd, command),
  addSplit: (presetIndex: number, name: string): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:addSplit', presetIndex, name),
  removeSplit: (presetIndex: number): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:removeSplit', presetIndex),
  setPaneRatios: (presetIndex: number, ratios: number[]): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setPaneRatios', presetIndex, ratios),
  chooseDir: (): Promise<string | null> => ipcRenderer.invoke('snowconfig:chooseDir'),
  openConfigDir: (): Promise<string> => ipcRenderer.invoke('snowconfig:openConfigDir'),
  setTheme: (theme: string): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setTheme', theme),
  setTourSeen: (): Promise<SnowconfigResult> => ipcRenderer.invoke('snowconfig:setTourSeen'),
  setHooksPrompted: (): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setHooksPrompted'),
  setLayout: (patch: Partial<Layout>): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setLayout', patch),
  setWorkspaceOrder: (order: string[]): Promise<SnowconfigResult> =>
    ipcRenderer.invoke('snowconfig:setWorkspaceOrder', order),
  onChanged: (callback: (result: SnowconfigResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: SnowconfigResult): void => callback(result)
    ipcRenderer.on('snowconfig:changed', listener)
    return () => ipcRenderer.removeListener('snowconfig:changed', listener)
  }
}

const worktreeSetup = {
  get: (cwd: string): Promise<WorktreeSetupState | null> =>
    ipcRenderer.invoke('worktreeSetup:get', cwd),
  set: (cwd: string, edit: WorktreeSetupEdit): Promise<WorktreeSetupSaved> =>
    ipcRenderer.invoke('worktreeSetup:set', cwd, edit)
}

const agents = {
  get: (): Promise<AgentsResult> => ipcRenderer.invoke('agents:get'),
  onChanged: (callback: (result: AgentsResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: AgentsResult): void => callback(result)
    ipcRenderer.on('agents:changed', listener)
    return () => ipcRenderer.removeListener('agents:changed', listener)
  }
}

const hooks = {
  pending: (): Promise<HooksResult | null> => ipcRenderer.invoke('hooks:pending'),
  state: (): Promise<HooksState> => ipcRenderer.invoke('hooks:state'),
  run: (
    action: 'install' | 'remove' | 'protection',
    protection?: 'warn' | 'deny' | 'off'
  ): Promise<HooksResult> => ipcRenderer.invoke('hooks:run', action, protection),
  onChanged: (callback: (result: HooksResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: HooksResult): void => callback(result)
    ipcRenderer.on('hooks:changed', listener)
    return () => ipcRenderer.removeListener('hooks:changed', listener)
  }
}

const cli = {
  pending: (): Promise<Preset | null> => ipcRenderer.invoke('cli:pending'),
  onOpen: (callback: (preset: Preset) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, preset: Preset): void => callback(preset)
    ipcRenderer.on('cli:open', listener)
    return () => ipcRenderer.removeListener('cli:open', listener)
  },
  pendingBrowse: (): Promise<BrowseRequest[]> => ipcRenderer.invoke('cli:pendingBrowse'),
  onBrowse: (callback: (request: BrowseRequest) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, request: BrowseRequest): void => callback(request)
    ipcRenderer.on('cli:browse', listener)
    return () => ipcRenderer.removeListener('cli:browse', listener)
  },
  pendingPullRequest: (): Promise<GitPullRequestResult | null> =>
    ipcRenderer.invoke('cli:pendingPullRequest'),
  onPullRequest: (callback: (result: GitPullRequestResult) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, result: GitPullRequestResult): void => callback(result)
    ipcRenderer.on('cli:pullRequest', listener)
    return () => ipcRenderer.removeListener('cli:pullRequest', listener)
  }
}

const api = {
  terminal,
  browser,
  git,
  files,
  code,
  editor,
  project,
  workflow,
  pullRequests,
  reviews,
  theme,
  snowignore,
  snowconfig,
  worktreeSetup,
  agents,
  hooks,
  cli
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ActionBar from './components/ActionBar'
import CommitView from './components/CommitView'
import RangeView from './components/RangeView'
import FileTab from './components/FileTab'
import SidePanel from './components/SidePanel'
import Session from './components/Session'
import BrowserTab from './components/BrowserTab'
import TabBar from './components/TabBar'
import HomePage from './components/HomePage'
import ResizeHandle from './components/ResizeHandle'
import PanelRestore from './components/PanelRestore'
import Tour from './components/Tour'
import WorkflowManager from './components/WorkflowManager'
import ReviewQueue from './components/ReviewQueue'
import WorkingDiffView from './components/WorkingDiffView'
import FailureDialog from './components/FailureDialog'
import PaneBoundary from './components/PaneBoundary'
import { normalizePath } from './format'
import { nextTerminalId } from './terminalId'
import { flattenTree, ownerFor, sortTree, tabTree, type SortList } from './tabTree'
import { useKeybinds, usePresetDigitKeybind } from './keybinds'
import { useAgents, type AgentSession } from './useAgents'
import { useAppNotices } from './useAppNotices'
import { useCollapsiblePane } from './useCollapsiblePane'
import { useRepoDiscovery } from './useRepoDiscovery'
import { useRunningCommands } from './useRunningCommands'
import { CodeSearchContext, useCodeSearch } from './useCodeSearch'
import { useSnowconfig, type Preset } from './useSnowconfig'
import { useProjectShapes } from './useProjectShapes'
import { groupPresets, groupedPresets } from './presetGroups'
import { useTabGroups } from './useTabGroups'
import type { WorkflowReviewTarget } from './workflowRows'
import type { PullRequestHandoff } from './usePullRequestHandoff'

type GitPullRequestResult = Awaited<ReturnType<typeof window.api.git.openPullRequest>>
import {
  actionReposOf,
  browserTabShowing,
  commandItemsOf,
  commandPresetsOf,
  inheritedPreset,
  mergeCodeLinks,
  mergeTurns,
  panelViewFor,
  unseenPanelViews,
  choosePanel,
  markCodeLinkOpened,
  linksSourceOf,
  codeLinkKey,
  openSessionsOf,
  presetIndexFor,
  repoEntriesOf,
  sessionStatusesOf,
  shellTerminals,
  tabCwdOf,
  samePage,
  tabForTerminal,
  tabLabels,
  type ActiveId,
  type TabTurn,
  type AppPage,
  type CodeLinkTarget,
  type FileLocation,
  type CommandItem,
  type Overlay,
  type Pane,
  type PanelChoice,
  type PanelSignals,
  type PanelView,
  type RepoEntry,
  type ChildTab,
  type Split,
  type Tab,
  type TabCodeLinks,
  type TerminalStatuses
} from './appModel'
import {
  agentDirsOf,
  terminalAgentsOf,
  visibleAgentSessions,
  workflowSessionsOf,
  type SessionStatus
} from './agentStatus'

const GIT_MIN = 220
const GIT_COLLAPSE = 120
const reviewBrowserId = 0

function App(): React.JSX.Element {
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState<ActiveId>('home')
  const [cwds, setCwds] = useState<Record<number, string | undefined>>({})
  const [panes, setPanes] = useState<Record<number, Pane[]>>({})
  const [splits, setSplits] = useState<Record<number, Split>>({})
  const [overlays, setOverlays] = useState<Record<number, Overlay>>({})
  const [codeLinks, setCodeLinks] = useState<Record<number, TabCodeLinks>>({})
  const [turns, setTurns] = useState<Record<number, TabTurn>>({})
  const [panelChoices, setPanelChoices] = useState<Record<number, PanelChoice>>({})
  const [browserTitles, setBrowserTitles] = useState<Record<number, string>>({})
  const browserUrlsRef = useRef<Record<number, string>>({})
  const splitUrlsRef = useRef<Record<number, { splitId: number; url: string }>>({})
  const [terminalStatuses, setTerminalStatuses] = useState<TerminalStatuses>({})
  const [titles, setTitles] = useState<Record<number, string>>({})
  const [interruptedTerminals, setInterruptedTerminals] = useState<Record<number, number>>({})
  const [frozen, setFrozen] = useState<{ entries: RepoEntry[] } | null>(null)
  const [tourDismissed, setTourDismissed] = useState(false)
  const [pickedRepo, setPickedRepo] = useState<string | null>(null)
  const [notice, setNotice] = useAppNotices()
  const { running, toggleCommand } = useRunningCommands()
  const gitPanelRef = useRef<HTMLDivElement>(null)
  const nextIdRef = useRef(1)
  const tabsRef = useRef(tabs)
  const activeIdRef = useRef(activeId)
  const lastVisitedRef = useRef<AppPage>('home')
  const cwdsRef = useRef(cwds)
  const panesRef = useRef(panes)
  const splitsRef = useRef(splits)
  useLayoutEffect(() => {
    tabsRef.current = tabs
    activeIdRef.current = activeId
    if (typeof activeId === 'string') lastVisitedRef.current = activeId
    cwdsRef.current = cwds
    panesRef.current = panes
    splitsRef.current = splits
  }, [tabs, activeId, cwds, panes, splits])
  const {
    presets,
    name: configName,
    startupCommand,
    gradients,
    theme: themeName,
    tourSeen,
    hooksPrompted,
    keybinds,
    layout,
    workspaceOrder,
    setWorkspaceOrder,
    error: presetsError,
    loaded: configLoaded
  } = useSnowconfig()
  const { shapes: projectShapes, ready: presetsReady } = useProjectShapes(
    presets,
    configLoaded,
    activeId === 'home'
  )
  const presetGroups = useMemo(() => groupPresets(presets, projectShapes), [presets, projectShapes])
  const visiblePresets = useMemo(() => groupedPresets(presetGroups), [presetGroups])

  const gitPane = useCollapsiblePane({
    min: GIT_MIN,
    collapseAt: GIT_COLLAPSE,
    defaultSize: 320,
    savedSize: layout.gitWidth,
    savedCollapsed: layout.gitCollapsed,
    maxSize: () => window.innerWidth - 320,
    persist: (size, collapsed) =>
      window.api.snowconfig.setLayout({ gitWidth: size, gitCollapsed: collapsed })
  })

  const activeTab = tabs.find((t) => t.id === activeId)
  const panelKey = activeTab?.id ?? -1
  const linksTabId = linksSourceOf(activeTab)
  const activeLinks = linksTabId === undefined ? undefined : codeLinks[linksTabId]
  const activeTurn = linksTabId === undefined ? undefined : turns[linksTabId]
  const linksSignal = activeLinks?.signature
  const panelSignals = useMemo<PanelSignals>(() => ({ links: linksSignal }), [linksSignal])
  const panelView = panelViewFor(panelChoices[panelKey])
  const unseenViews = unseenPanelViews(panelChoices[panelKey], panelSignals)
  const choosePanelView = useCallback(
    (view: PanelView): void =>
      setPanelChoices((prev) => ({
        ...prev,
        [panelKey]: choosePanel(prev[panelKey], view, panelSignals)
      })),
    [panelKey, panelSignals]
  )
  const cwd =
    activeTab &&
    (activeTab.kind === 'commit' || activeTab.kind === 'diff' || activeTab.kind === 'file')
      ? activeTab.cwd
      : cwds[activeTab?.id ?? -1]
  const filesCwd =
    activeTab?.kind === 'file'
      ? activeTab.treeCwd
      : activeTab?.kind === 'shell'
        ? (cwd ?? activeTab.cwd)
        : cwd
  const repoEntries = useMemo(
    () => repoEntriesOf(activeTab, cwd, cwds, panes),
    [activeTab, cwd, cwds, panes]
  )

  const activeEntries = frozen ? frozen.entries : repoEntries
  const discoverKey = activeEntries.map((entry) => entry.cwd).join('\n')
  const repos = useRepoDiscovery(discoverKey)

  const actionRepos = useMemo(
    () => actionReposOf(repos ?? [], activeEntries, presets),
    [repos, activeEntries, presets]
  )

  const repoIndex = Math.max(
    0,
    actionRepos.findIndex((e) => e.cwd === pickedRepo)
  )
  const activeRepo = actionRepos[repoIndex]
  const actionCwd = activeRepo?.cwd
  const switchRepo = (): void => {
    if (actionRepos.length < 2) return
    setPickedRepo(actionRepos[(repoIndex + 1) % actionRepos.length].cwd)
  }

  const repoPresetName = activeRepo?.presetName
  const repoPresetCwd = activeRepo?.presetCwd
  const commandPresets = useMemo(
    () =>
      commandPresetsOf(presets, activeEntries, {
        presetName: repoPresetName,
        presetCwd: repoPresetCwd
      }),
    [presets, activeEntries, repoPresetName, repoPresetCwd]
  )

  const commandItems = useMemo(
    () => commandItemsOf(presets, commandPresets),
    [presets, commandPresets]
  )

  const managePresetIndex = commandPresets[0] ?? -1

  const tabCwd = useCallback((tab: Tab): string | undefined => tabCwdOf(tab, cwds), [cwds])

  const agentSessions = useAgents()
  const [linkSource, setLinkSource] = useState<{
    sessions: AgentSession[]
    tabs: Tab[]
    panes: Record<number, Pane[]>
  } | null>(null)
  if (
    linkSource?.sessions !== agentSessions ||
    linkSource.tabs !== tabs ||
    linkSource.panes !== panes
  ) {
    setLinkSource({ sessions: agentSessions, tabs, panes })
    setCodeLinks((prev) => mergeCodeLinks(prev, agentSessions, tabs, panes))
    setTurns((prev) => mergeTurns(prev, agentSessions, tabs, panes))
  }
  const statusAgentSessions = useMemo(
    () => visibleAgentSessions(agentSessions, interruptedTerminals),
    [agentSessions, interruptedTerminals]
  )
  const workflowAgentSessions = useMemo<AgentSession[]>(
    () =>
      workflowSessionsOf(
        statusAgentSessions,
        shellTerminals(tabs, panes, terminalStatuses, titles, tabCwd)
      ),
    [statusAgentSessions, tabs, panes, terminalStatuses, titles, tabCwd]
  )

  const agentDirs = useMemo(() => agentDirsOf(statusAgentSessions, {}), [statusAgentSessions])
  const terminalAgents = useMemo(
    () => terminalAgentsOf(statusAgentSessions, {}),
    [statusAgentSessions]
  )

  const { sessionDirStatuses, sessionDirTitles, tabStatuses } = useMemo(
    () =>
      sessionStatusesOf({
        tabs,
        panes,
        terminalStatuses,
        titles,
        tabCwd,
        agentDirs,
        terminalAgents
      }),
    [tabs, tabCwd, panes, terminalStatuses, titles, agentDirs, terminalAgents]
  )

  const tabGroups = useTabGroups(tabs, tabCwd)

  const groupKeyOf = useCallback((id: number) => tabGroups[id]?.key ?? null, [tabGroups])
  const groupKeyRef = useRef(groupKeyOf)
  const tree = useMemo(() => tabTree(tabs, groupKeyOf), [tabs, groupKeyOf])
  const orderedTabs = useMemo(() => flattenTree(tree), [tree])
  const orderedTabsRef = useRef(orderedTabs)
  useLayoutEffect(() => {
    groupKeyRef.current = groupKeyOf
    orderedTabsRef.current = orderedTabs
  }, [groupKeyOf, orderedTabs])

  const barSegments = useMemo(
    () =>
      tree.map((segment) => {
        const first = segment.families[0].tab.id
        return {
          group: segment.group,
          color: segment.group == null ? null : (tabGroups[first]?.repo ?? null),
          families: segment.families.map(({ tab, children }) => ({
            tab: { id: tab.id, kind: tab.kind },
            children: children.map((child) => ({ id: child.id, kind: child.kind })),
            preset:
              tab.kind === 'shell' && tab.presetName
                ? presets.find((preset) => preset.name === tab.presetName)
                : undefined
          }))
        }
      }),
    [tree, tabGroups, presets]
  )

  const labels = useMemo(() => tabLabels(tabs, cwds, browserTitles), [tabs, cwds, browserTitles])

  const openSessions = useMemo(
    () => openSessionsOf(tabs, panes, tabCwd, labels, tabStatuses, titles),
    [tabs, panes, tabCwd, labels, tabStatuses, titles]
  )

  const addSession = useCallback(
    (preset?: Preset): void => {
      const id = nextIdRef.current++
      const cwd = preset?.cwd
      setTabs((prev) => [
        ...prev,
        {
          kind: 'shell',
          id,
          cwd,
          startupCommand: preset?.startupCommand,
          presetName: preset?.name,
          bottomTerminalId: nextTerminalId()
        }
      ])
      if (cwd) setCwds((prev) => ({ ...prev, [id]: cwd }))
      const splitPanes: Pane[] = (preset?.splits ?? [])
        .map((name) => presets.find((p) => p.name === name))
        .filter((p): p is Preset => p != null)
        .map((p) => ({
          id: nextTerminalId(),
          cwd: p.cwd,
          startupCommand: p.startupCommand ?? startupCommand ?? 'claude',
          presetName: p.name
        }))
      setPanes((prev) => ({ ...prev, [id]: [{ id: nextTerminalId() }, ...splitPanes] }))
      setActiveId(id)
    },
    [presets, startupCommand]
  )

  const addDefaultSession = useCallback(() => {
    addSession(presets.find((p) => p.default))
  }, [addSession, presets])

  const addSessionRef = useRef(addSession)
  useEffect(() => {
    addSessionRef.current = addSession
  })

  useEffect(() => {
    const open = (preset: Preset): void => {
      addSessionRef.current(presets.find((p) => p.name === preset.name) ?? preset)
    }
    if (presets.length > 0)
      window.api.cli.pending().then((preset) => {
        if (preset) open(preset)
      })
    return window.api.cli.onOpen(open)
  }, [presets])

  const openTab = useCallback((tab: ChildTab, owner?: number | null): void => {
    const parent =
      owner === undefined
        ? ownerFor(tabsRef.current.find((t) => t.id === activeIdRef.current))
        : (owner ?? undefined)
    setTabs((prev) => [...prev, { ...tab, owner: parent }])
    setActiveId(tab.id)
  }, [])

  const openCommit = useCallback(
    (cwd: string, hash: string): void => {
      const existing = tabsRef.current.find(
        (t) => t.kind === 'commit' && !t.range && t.cwd === cwd && t.hash === hash
      )
      if (existing) {
        setActiveId(existing.id)
        return
      }
      openTab({ kind: 'commit', id: nextIdRef.current++, cwd, hash })
    },
    [openTab]
  )

  const openRange = useCallback(
    (cwd: string, base: string | null, head: string): void => {
      const existing = tabsRef.current.find(
        (t) => t.kind === 'commit' && t.range?.base === base && t.cwd === cwd && t.hash === head
      )
      if (existing) {
        setActiveId(existing.id)
        return
      }
      openTab({ kind: 'commit', id: nextIdRef.current++, cwd, hash: head, range: { base } })
    },
    [openTab]
  )

  const openDiff = useCallback(
    (cwd: string, branch: string, file?: string): void => {
      const existing = tabsRef.current.find((t) => t.kind === 'diff' && !t.review && t.cwd === cwd)
      if (existing) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === existing.id && t.kind === 'diff'
              ? { ...t, branch, focus: file, focusKey: t.focusKey + 1 }
              : t
          )
        )
        setActiveId(existing.id)
        return
      }
      openTab({ kind: 'diff', id: nextIdRef.current++, cwd, branch, focus: file, focusKey: 0 })
    },
    [openTab]
  )

  const openFile = useCallback(
    ({ root, path, line, endLine, linksFrom }: FileLocation): void => {
      const existing = tabsRef.current.find(
        (t) => t.kind === 'file' && t.cwd === root && t.path === path
      )
      if (existing) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === existing.id && t.kind === 'file'
              ? {
                  ...t,
                  treeCwd: filesCwd,
                  line,
                  endLine,
                  linksFrom,
                  lineKey: Date.now()
                }
              : t
          )
        )
        setPanelChoices((prev) => ({
          ...prev,
          [existing.id]: choosePanel(prev[existing.id], panelView, {})
        }))
        setActiveId(existing.id)
        return
      }
      const id = nextIdRef.current++
      setPanelChoices((prev) => ({ ...prev, [id]: { view: panelView, seen: {} } }))
      openTab(
        {
          kind: 'file',
          id,
          cwd: root,
          path,
          treeCwd: filesCwd,
          line,
          endLine,
          linksFrom,
          lineKey: Date.now()
        },
        linksFrom
      )
    },
    [openTab, filesCwd, panelView]
  )

  const showSearch = useCallback(
    (key: number): void => {
      setPanelChoices((prev) => ({
        ...prev,
        [key]: choosePanel(prev[key], 'search', panelSignals)
      }))
      if (key === panelKey && gitPane.collapsed) gitPane.restore()
    },
    [panelKey, panelSignals, gitPane]
  )

  const codeSearch = useCodeSearch(openFile, showSearch, panelKey)

  const openReview = useCallback(
    (targets: WorkflowReviewTarget[]): void => {
      if (targets.length === 0) return
      const current = targets[0]
      const existing = tabsRef.current.find((tab) => tab.kind === 'diff' && tab.review)
      if (existing) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === existing.id && tab.kind === 'diff'
              ? {
                  ...tab,
                  cwd: current.cwd,
                  branch: current.branch,
                  focus: undefined,
                  focusKey: tab.focusKey + 1,
                  review: { targets, index: 0 }
                }
              : tab
          )
        )
        setActiveId(existing.id)
        return
      }
      openTab({
        kind: 'diff',
        id: nextIdRef.current++,
        cwd: current.cwd,
        branch: current.branch,
        focusKey: 0,
        review: { targets, index: 0 }
      })
    },
    [openTab]
  )

  const moveReview = useCallback((id: number, offset: -1 | 1): void => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== id || tab.kind !== 'diff' || !tab.review) return tab
        const index = Math.max(
          0,
          Math.min(tab.review.targets.length - 1, tab.review.index + offset)
        )
        if (index === tab.review.index) return tab
        const current = tab.review.targets[index]
        return {
          ...tab,
          cwd: current.cwd,
          branch: current.branch,
          focus: undefined,
          focusKey: tab.focusKey + 1,
          review: { ...tab.review, index }
        }
      })
    )
  }, [])

  const openBrowser = useCallback(
    (url = 'https://www.google.com', owner?: number | null): void => {
      openTab({ kind: 'browser', id: nextIdRef.current++, url }, owner)
    },
    [openTab]
  )

  const openUrl = useCallback(
    (url: string, owner?: number | null): void => {
      const existing = browserTabShowing(tabsRef.current, browserUrlsRef.current, url)
      if (existing === undefined) openBrowser(url, owner)
      else setActiveId(existing)
    },
    [openBrowser]
  )

  const [prHandoff, setPrHandoff] = useState<PullRequestHandoff | null>(null)

  const openPullRequest = useCallback(
    (cwd: string | undefined, result: GitPullRequestResult): void => {
      if (!result.url) return
      if (!cwd || !result.branch || !result.forge) {
        openBrowser(result.url)
        return
      }
      const { url, branch, forge } = result
      setPrHandoff((prev) => ({ seq: (prev?.seq ?? 0) + 1, cwd, branch, url, forge }))
      setActiveId('reviews')
    },
    [openBrowser]
  )

  const openBlankBrowser = useCallback(() => {
    openBrowser(undefined, null)
  }, [openBrowser])

  const splitActive = useCallback(
    (preset?: Preset): void => {
      const tab = tabsRef.current.find((t) => t.id === activeIdRef.current)
      if (tab?.kind !== 'shell') return
      const paneId = nextTerminalId()
      const pane: Pane = preset
        ? {
            id: paneId,
            cwd: preset.cwd,
            startupCommand: preset.startupCommand ?? startupCommand ?? 'claude',
            presetName: preset.name
          }
        : { id: paneId }
      setPanes((prev) => ({ ...prev, [tab.id]: [...(prev[tab.id] ?? []), pane] }))
    },
    [startupCommand]
  )

  const splitActiveBlank = useCallback(() => {
    splitActive()
  }, [splitActive])

  const handleSetupStarted = useCallback((sessionId: number): void => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === sessionId && tab.kind === 'shell' && tab.setupCommand
          ? { ...tab, setupCommand: undefined }
          : tab
      )
    )
  }, [])

  const closeOverlay = useCallback((sessionId: number): void => {
    setOverlays((prev) => {
      if (!(sessionId in prev)) return prev
      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  }, [])

  const handleSplitUrl = useCallback((sessionId: number, splitId: number, url: string): void => {
    splitUrlsRef.current[sessionId] = { splitId, url }
  }, [])

  const browse = useCallback(
    (request: { url: string; split: boolean; terminalId?: number }): void => {
      const tabId =
        request.terminalId !== undefined
          ? tabForTerminal(tabsRef.current, panesRef.current, request.terminalId)
          : null
      const current = tabId === null ? undefined : splitsRef.current[tabId]
      if (!request.split || tabId === null || (current && current.kind !== 'browser')) {
        openUrl(request.url, tabId)
        return
      }
      const live = splitUrlsRef.current[tabId]
      const showing =
        current?.kind === 'browser' &&
        (samePage(current.url, request.url) ||
          (live?.splitId === current.id && samePage(live.url, request.url)))
      if (!showing) {
        const id = nextIdRef.current++
        setSplits((prev) => ({ ...prev, [tabId]: { kind: 'browser', id, url: request.url } }))
      }
      closeOverlay(tabId)
      setActiveId(tabId)
    },
    [openUrl, closeOverlay]
  )

  useEffect(() => {
    window.api.cli.pendingBrowse().then((requests) => requests.forEach(browse))
    return window.api.cli.onBrowse(browse)
  }, [browse])

  const openSplit = (split: Split): void => {
    if (!activeTab || activeTab.kind !== 'shell') return
    setSplits((prev) => ({ ...prev, [activeTab.id]: split }))
    closeOverlay(activeTab.id)
  }

  const openCommitSplit = (cwd: string, hash: string): void => {
    openSplit({ kind: 'commit', cwd, hash })
  }

  const openDiffSplit = (cwd: string): void => {
    openSplit({ kind: 'diff', cwd })
  }

  const openBrowserSplit = (): void => {
    const id = nextIdRef.current++
    openSplit({ kind: 'browser', id, url: 'https://www.google.com' })
  }

  const hasBrowserSplit =
    activeTab?.kind === 'shell' &&
    splits[activeTab.id]?.kind === 'browser' &&
    !overlays[activeTab.id]

  const getSplitMenuPosition = useCallback(
    (button: DOMRect): { x: number; y: number } => {
      if (hasBrowserSplit) {
        const panel = gitPanelRef.current?.getBoundingClientRect()
        if (panel) return { x: panel.left, y: panel.top }
      }
      return { x: button.left, y: button.bottom + 4 }
    },
    [hasBrowserSplit]
  )

  const closeSplit = useCallback((sessionId: number): void => {
    setSplits((prev) => {
      if (!(sessionId in prev)) return prev
      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  }, [])

  const openCodeLinkSplit = useCallback((target: Omit<CodeLinkTarget, 'key'>): void => {
    const tab = tabsRef.current.find((t) => t.id === activeIdRef.current)
    if (!tab || tab.kind !== 'shell') return
    setOverlays((prev) => ({ ...prev, [tab.id]: { ...target, key: Date.now() } }))
    setCodeLinks((prev) => markCodeLinkOpened(prev, tab.id, codeLinkKey(target.root, target)))
  }, [])

  const openCodeLink = useCallback(
    (target: Omit<CodeLinkTarget, 'key'>): void => {
      const source = linksSourceOf(tabsRef.current.find((t) => t.id === activeIdRef.current))
      if (source === undefined) return
      setCodeLinks((prev) => markCodeLinkOpened(prev, source, codeLinkKey(target.root, target)))
      openFile({ ...target, linksFrom: source })
    },
    [openFile]
  )

  const openFileSplit = useCallback(({ root, path }: { root: string; path: string }): void => {
    const tab = tabsRef.current.find((t) => t.id === activeIdRef.current)
    if (!tab || tab.kind !== 'shell') return
    setOverlays((prev) => ({ ...prev, [tab.id]: { root, path, key: Date.now(), wholeFile: true } }))
  }, [])

  const openTurn = useCallback((): void => {
    const tab = tabsRef.current.find((t) => t.id === activeIdRef.current)
    if (!tab || tab.kind !== 'shell') return
    setOverlays((prev) => ({ ...prev, [tab.id]: { kind: 'turn', key: Date.now() } }))
  }, [])

  const closePane = useCallback((sessionId: number, paneId: number): void => {
    setPanes((prev) => {
      const current = prev[sessionId]
      if (!current || current.length <= 1) return prev
      return { ...prev, [sessionId]: current.filter((p) => p.id !== paneId) }
    })
  }, [])

  const handleSessionCwd = useCallback((sessionId: number, next: string): void => {
    setCwds((prev) => (prev[sessionId] === next ? prev : { ...prev, [sessionId]: next }))
  }, [])

  const handleSessionStatus = useCallback(
    (sessionId: number, nextTerminalStatuses: Record<number, SessionStatus>): void => {
      setTerminalStatuses((prev) => ({ ...prev, [sessionId]: nextTerminalStatuses }))
    },
    []
  )

  const handleSessionTitle = useCallback((sessionId: number, title: string): void => {
    setTitles((prev) => (prev[sessionId] === title ? prev : { ...prev, [sessionId]: title }))
  }, [])

  const handleSessionInterrupt = useCallback((_sessionId: number, terminalId: number): void => {
    setInterruptedTerminals((prev) => ({ ...prev, [terminalId]: Date.now() }))
  }, [])

  const handleBottomLayout = useCallback((height: number, collapsed: boolean): void => {
    window.api.snowconfig.setLayout({ bottomHeight: height, bottomCollapsed: collapsed })
  }, [])

  const handlePaneRatios = useCallback(
    (sessionId: number, ratios: number[]): void => {
      const tab = tabsRef.current.find((t) => t.id === sessionId)
      if (tab?.kind !== 'shell' || !tab.presetName) return
      const index = presetIndexFor(presets, { presetName: tab.presetName })
      const preset = presets[index]
      if (!preset || ratios.length !== 1 + (preset.splits?.length ?? 0)) return
      window.api.snowconfig.setPaneRatios(index, ratios)
    },
    [presets]
  )

  const addCommand = useCallback(
    (command: string): void => {
      window.api.snowconfig.addCommand(managePresetIndex, command)
    },
    [managePresetIndex]
  )

  const removeCommand = useCallback((item: CommandItem): void => {
    window.api.snowconfig.removeCommand(item.presetIndex, item.index)
  }, [])

  const panelless = activeId === 'home' || activeId === 'reviews'
  const panelHidden = gitPane.collapsed || panelless

  const showTour =
    !tourSeen && !tourDismissed && activeTab?.kind === 'shell' && repos != null && repos.length > 0

  const closeTour = (): void => {
    window.api.snowconfig.setTourSeen()
    setTourDismissed(true)
  }

  const closeSessions = useCallback((closing: number[]): void => {
    const current = orderedTabsRef.current
    const parents = new Set(closing)
    const ids = [
      ...closing,
      ...current
        .filter((t) => t.kind !== 'shell' && t.owner != null && parents.has(t.owner))
        .map((t) => t.id)
    ]
    const idSet = new Set(ids)
    const remaining = current.filter((t) => !idSet.has(t.id))
    const active = activeIdRef.current
    if (typeof active === 'number' && idSet.has(active)) {
      const index = current.findIndex((t) => t.id === active)
      const neighbor =
        current.slice(0, index).findLast((t) => !idSet.has(t.id)) ??
        current.slice(index + 1).find((t) => !idSet.has(t.id))
      setActiveId(neighbor ? neighbor.id : lastVisitedRef.current)
    }
    setTabs(remaining)
    const dropKeys = <T,>(prev: Record<number, T>): Record<number, T> => {
      const next = { ...prev }
      for (const id of ids) delete next[id]
      return next
    }
    setCwds(dropKeys)
    setPanes(dropKeys)
    setSplits(dropKeys)
    setOverlays(dropKeys)
    setCodeLinks(dropKeys)
    setTurns(dropKeys)
    setPanelChoices(dropKeys)
    setBrowserTitles(dropKeys)
    browserUrlsRef.current = dropKeys(browserUrlsRef.current)
    splitUrlsRef.current = dropKeys(splitUrlsRef.current)
    setTerminalStatuses(dropKeys)
    setTitles(dropKeys)
  }, [])

  const closeSession = useCallback((id: number): void => closeSessions([id]), [closeSessions])

  const openWorktree = useCallback(
    (worktree: string, repo?: string, setup?: string): void => {
      const existing = tabsRef.current.find(
        (tab) =>
          tab.kind === 'shell' &&
          (normalizePath(tab.cwd ?? cwdsRef.current[tab.id] ?? '') === normalizePath(worktree) ||
            normalizePath(cwdsRef.current[tab.id] ?? '') === normalizePath(worktree))
      )
      if (existing) {
        setActiveId(existing.id)
        return
      }

      const current = tabsRef.current.find((tab) => tab.id === activeIdRef.current)
      const parentCwd =
        current?.kind === 'shell' ? (current.cwd ?? cwdsRef.current[current.id]) : undefined
      const inherited = inheritedPreset(presets, repo, current, parentCwd)
      const id = nextIdRef.current++
      setTabs((prev) => [
        ...prev,
        {
          kind: 'shell',
          id,
          cwd: worktree,
          startupCommand: inherited?.startupCommand,
          presetName: inherited?.name,
          bottomTerminalId: nextTerminalId(),
          setupCommand: setup
        }
      ])
      setCwds((prev) => ({ ...prev, [id]: worktree }))
      setPanes((prev) => ({ ...prev, [id]: [{ id: nextTerminalId() }] }))
      setActiveId(id)
    },
    [presets]
  )

  const closeWorktree = useCallback(
    (worktree: string): void => {
      const tab = tabsRef.current.find(
        (candidate) =>
          candidate.kind === 'shell' &&
          normalizePath(candidate.cwd ?? cwdsRef.current[candidate.id] ?? '') ===
            normalizePath(worktree)
      )
      if (tab) closeSession(tab.id)
    },
    [closeSession]
  )

  const openWorkflows = useCallback((): void => {
    setActiveId('workflows')
  }, [])

  const openReviews = useCallback((): void => {
    setActiveId('reviews')
  }, [])

  const openLooseUrl = useCallback((url: string): void => openUrl(url, null), [openUrl])

  const sortTabs = useCallback((list: SortList, from: number, to: number, count: number): void => {
    setTabs((prev) => sortTree(tabTree(prev, groupKeyRef.current), list, from, to, count) ?? prev)
  }, [])

  const detachTab = useCallback((id: number): void => {
    setTabs((prev) =>
      flattenTree(tabTree(prev, groupKeyRef.current)).map((tab) =>
        tab.id === id && tab.kind !== 'shell' ? { ...tab, owner: undefined } : tab
      )
    )
  }, [])

  const cycleTab = (delta: number): void => {
    const order: ActiveId[] = ['home', ...orderedTabs.map((t) => t.id)]
    const index = order.indexOf(activeId)
    if (index === -1) return
    setActiveId(order[(index + delta + order.length) % order.length])
  }

  useKeybinds(keybinds, {
    newTab: addDefaultSession,
    closeTab: typeof activeId === 'number' ? () => closeSession(activeId) : undefined,
    nextTab: tabs.length > 0 ? () => cycleTab(1) : undefined,
    prevTab: tabs.length > 0 ? () => cycleTab(-1) : undefined,
    newSplit: activeTab?.kind === 'shell' ? () => splitActive() : undefined,
    diffSplit:
      activeTab?.kind === 'shell' && actionCwd ? () => openDiffSplit(actionCwd) : undefined,
    runCommand: commandItems[0] ? () => toggleCommand(commandItems[0]) : undefined,
    switchRepo: actionRepos.length > 1 ? switchRepo : undefined,
    focusCommit: actionCwd
      ? () => document.querySelector<HTMLInputElement>('.actionbar-input')?.focus()
      : undefined,
    searchFiles: filesCwd
      ? () => {
          choosePanelView('files')
          if (gitPane.collapsed) gitPane.restore()
          requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>('.file-tree-search-input')?.select()
          )
        }
      : undefined,
    openWorkflows,
    openReviews
  })

  usePresetDigitKeybind(
    keybinds,
    'splitPreset',
    activeId === 'home' || activeTab?.kind === 'shell'
      ? (index) => {
          const preset = visiblePresets[index]
          if (!preset) return
          if (activeId === 'home') addSession(preset)
          else splitActive(preset)
        }
      : undefined
  )

  usePresetDigitKeybind(keybinds, 'openPreset', (index) => {
    const preset = visiblePresets[index]
    if (preset) addSession(preset)
  })

  const mountedTabs = useMemo(() => [...tabs].sort((a, b) => a.id - b.id), [tabs])

  return (
    <CodeSearchContext.Provider value={codeSearch.run}>
      <div className="app">
        <PaneBoundary label="Action bar" className="pane-error-bar">
          <ActionBar
            cwd={actionCwd}
            repoName={activeRepo?.name}
            repoCount={actionRepos.length}
            onSwitchRepo={switchRepo}
            frozen={frozen !== null}
            onFreeze={(on) => setFrozen(on ? { entries: repoEntries } : null)}
            onOpenPullRequest={openPullRequest}
            onOpenWorktree={openWorktree}
            onCloseWorktree={closeWorktree}
            onManageWorkflows={openWorkflows}
            agentSessions={workflowAgentSessions}
            keybinds={keybinds}
          />
        </PaneBoundary>
        <div className="content">
          <div className="terminal-area">
            <TabBar
              segments={barSegments}
              activeId={activeId}
              labels={labels}
              statuses={tabStatuses}
              onSelect={setActiveId}
              onClose={closeSession}
              onCloseGroup={closeSessions}
              onAddGroup={addSession}
              onSort={sortTabs}
              onDetach={detachTab}
              onAdd={addDefaultSession}
              onOpenBrowser={openBlankBrowser}
              onOpenWorkflows={openWorkflows}
              onOpenReviews={openReviews}
              onSplit={splitActiveBlank}
              presets={visiblePresets}
              onSplitWithPreset={splitActive}
              onSplitWithBrowser={openBrowserSplit}
              getSplitMenuPosition={getSplitMenuPosition}
              onToggleCommand={toggleCommand}
              onAddCommand={managePresetIndex >= 0 ? addCommand : undefined}
              onRemoveCommand={removeCommand}
              commands={commandItems}
              running={running}
              canSplit={activeTab?.kind === 'shell'}
            />
            <div className="terminal-stack">
              <PaneBoundary label="Home" active={activeId === 'home'}>
                <HomePage
                  active={activeId === 'home'}
                  presets={presets}
                  groups={presetGroups}
                  ready={presetsReady}
                  name={configName}
                  theme={themeName ?? 'theme'}
                  error={presetsError}
                  hooksPrompted={hooksPrompted}
                  startupCommand={startupCommand}
                  onOpenPreset={addSession}
                />
              </PaneBoundary>
              <PaneBoundary label="Workspaces" active={activeId === 'workflows'}>
                <WorkflowManager
                  active={activeId === 'workflows'}
                  onLaunch={openWorktree}
                  onSelectSession={setActiveId}
                  onCloseSession={closeSession}
                  onOpenDiff={openDiff}
                  onReviewAll={openReview}
                  onOpenUrl={openUrl}
                  onCloseWorktree={closeWorktree}
                  sessionStatuses={sessionDirStatuses}
                  sessionTitles={sessionDirTitles}
                  agentSessions={workflowAgentSessions}
                  openSessions={openSessions}
                  workspaceOrder={workspaceOrder}
                  onWorkspaceOrderChange={setWorkspaceOrder}
                />
              </PaneBoundary>
              <PaneBoundary label="Reviews" active={activeId === 'reviews'}>
                <ReviewQueue
                  active={activeId === 'reviews'}
                  browserId={reviewBrowserId}
                  savedWidth={layout.reviewWidth}
                  handoff={prHandoff}
                  onOpenUrl={openLooseUrl}
                />
              </PaneBoundary>
              {mountedTabs.map((tab) => {
                const active = activeId === tab.id
                if (tab.kind === 'commit')
                  return (
                    <PaneBoundary key={tab.id} label="Commit" active={active}>
                      {tab.range ? (
                        <RangeView
                          active={active}
                          cwd={tab.cwd}
                          base={tab.range.base}
                          head={tab.hash}
                          onOpenCommit={openCommit}
                        />
                      ) : (
                        <CommitView
                          active={active}
                          cwd={tab.cwd}
                          hash={tab.hash}
                          onOpenCommit={openCommit}
                        />
                      )}
                    </PaneBoundary>
                  )
                if (tab.kind === 'diff')
                  return (
                    <PaneBoundary key={`${tab.id}:${tab.cwd}`} label="Diff" active={active}>
                      <WorkingDiffView
                        active={active}
                        cwd={tab.cwd}
                        focus={tab.focus}
                        focusKey={tab.focusKey}
                        review={
                          tab.review
                            ? {
                                index: tab.review.index,
                                total: tab.review.targets.length,
                                onPrevious: () => moveReview(tab.id, -1),
                                onNext: () => moveReview(tab.id, 1)
                              }
                            : undefined
                        }
                        onOpenCommit={openCommit}
                      />
                    </PaneBoundary>
                  )
                if (tab.kind === 'file')
                  return (
                    <PaneBoundary key={tab.id} label="File" active={active}>
                      <FileTab
                        active={active}
                        id={tab.id}
                        root={tab.cwd}
                        path={tab.path}
                        line={tab.line}
                        endLine={tab.endLine}
                        lineKey={tab.lineKey}
                        link={tab.linksFrom !== undefined}
                        onOpenCommit={openCommit}
                      />
                    </PaneBoundary>
                  )
                if (tab.kind === 'browser')
                  return (
                    <PaneBoundary key={tab.id} label="Browser" active={active}>
                      <BrowserTab
                        id={tab.id}
                        initialUrl={tab.url}
                        active={active}
                        onTitle={(title) =>
                          setBrowserTitles((prev) => ({ ...prev, [tab.id]: title }))
                        }
                        onUrl={(url) => {
                          browserUrlsRef.current[tab.id] = url
                        }}
                      />
                    </PaneBoundary>
                  )
                return (
                  <PaneBoundary key={tab.id} label="Session" active={active}>
                    <Session
                      id={tab.id}
                      bottomTerminalId={tab.bottomTerminalId}
                      active={active}
                      cwd={tab.cwd}
                      panes={panes[tab.id] ?? []}
                      startupCommand={tab.startupCommand ?? startupCommand ?? 'claude'}
                      setupCommand={tab.setupCommand}
                      split={splits[tab.id]}
                      overlay={overlays[tab.id]}
                      turn={turns[tab.id]}
                      keybinds={keybinds}
                      savedBottomHeight={layout.bottomHeight}
                      savedBottomCollapsed={layout.bottomCollapsed}
                      savedPaneRatios={presets.find((p) => p.name === tab.presetName)?.paneRatios}
                      onBottomLayout={handleBottomLayout}
                      onPaneRatios={handlePaneRatios}
                      onCloseSplit={closeSplit}
                      onSplitUrl={handleSplitUrl}
                      onCloseOverlay={closeOverlay}
                      onOpenCommit={openCommit}
                      onSetupStarted={handleSetupStarted}
                      onClosePane={closePane}
                      onCwd={handleSessionCwd}
                      onStatus={handleSessionStatus}
                      onTitle={handleSessionTitle}
                      onInterrupt={handleSessionInterrupt}
                    />
                  </PaneBoundary>
                )
              })}
            </div>
          </div>
          {!panelHidden && (
            <ResizeHandle
              axis="x"
              onStart={gitPane.onStart}
              onResize={gitPane.onResize}
              onEnd={gitPane.onEnd}
            />
          )}
          <PaneBoundary
            label="Git panel"
            active={!panelHidden}
            className="git-panel"
            style={{ flexBasis: gitPane.size }}
          >
            <SidePanel
              width={gitPane.size}
              collapsed={panelHidden}
              panelRef={gitPanelRef}
              view={panelView}
              unseen={unseenViews}
              onViewChange={choosePanelView}
              git={{
                repos,
                gradients,
                onOpenCommit: openCommit,
                onOpenCommitSplit: activeTab?.kind === 'shell' ? openCommitSplit : undefined,
                onOpenDiff: openDiff,
                onOpenDiffSplit: activeTab?.kind === 'shell' ? openDiffSplit : undefined,
                onOpenRange: openRange
              }}
              files={{
                cwd: filesCwd,
                onOpenFile: openFile,
                onOpenFileSplit: activeTab?.kind === 'shell' ? openFileSplit : undefined
              }}
              search={{
                search: codeSearch.search,
                onOpen: openFile,
                onClear: codeSearch.clear
              }}
              links={{
                links: activeLinks,
                turn: activeTab?.kind === 'shell' ? activeTurn : undefined,
                onOpenLink: linksTabId === undefined ? undefined : openCodeLink,
                onOpenLinkSplit: activeTab?.kind === 'shell' ? openCodeLinkSplit : undefined,
                onOpenTurn: activeTab?.kind === 'shell' ? openTurn : undefined
              }}
            />
          </PaneBoundary>
          {gitPane.collapsed && !panelless && (
            <PanelRestore
              className="panel-restore-git"
              label={'\u{f0797}'}
              title="Show git panel"
              onClick={gitPane.restore}
            />
          )}
        </div>
        {showTour && <Tour onClose={closeTour} />}
        {notice && <FailureDialog failure={notice} onDismiss={() => setNotice(null)} />}
      </div>
    </CodeSearchContext.Provider>
  )
}

export default App

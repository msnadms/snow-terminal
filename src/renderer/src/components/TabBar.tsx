import { Fragment, memo, useMemo, useState } from 'react'
import ContextMenu from './ContextMenu'
import { fileIcon } from '@renderer/fileIcons'
import type { SortList } from '@renderer/tabTree'
import { repoColor, useGroupPalette } from '@renderer/repoColor'
import { usePointerSort } from '@renderer/usePointerSort'
import type { ActiveId, CommandItem, SessionStatus, Tab } from '../appModel'
import type { Preset } from '../useSnowconfig'

export type BarTab = { id: number; kind: Tab['kind'] }
export type BarFamily = { tab: BarTab; children: BarTab[]; preset?: Preset }
export type BarSegment = { group: string | null; color: string | null; families: BarFamily[] }

interface TabBarProps {
  segments: BarSegment[]
  activeId: ActiveId
  labels: Record<number, string>
  statuses: Record<number, SessionStatus>
  commands: CommandItem[]
  running: Record<string, number>
  presets: Preset[]
  onSelect: (id: ActiveId) => void
  onClose: (id: number) => void
  onCloseGroup: (ids: number[]) => void
  onAddGroup: (preset: Preset) => void
  onSort: (list: SortList, from: number, to: number, count: number) => void
  onDetach: (id: number) => void
  onAdd: () => void
  onOpenBrowser: () => void
  onOpenWorkflows: () => void
  onOpenReviews: () => void
  onSplit: () => void
  onSplitWithPreset: (preset: Preset) => void
  onSplitWithBrowser: () => void
  getSplitMenuPosition: (button: DOMRect) => { x: number; y: number }
  onToggleCommand: (item: CommandItem) => void
  onAddCommand?: (command: string) => void
  onRemoveCommand: (item: CommandItem) => void
  canSplit: boolean
}

const kindIcons: Record<Exclude<Tab['kind'], 'shell' | 'file'>, string> = {
  browser: '\u{f0ac}',
  commit: '\u{f417}',
  diff: '\u{f044}'
}

const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

function sortListOf(id: string): SortList | null {
  if (id === 'top') return { kind: 'top' }
  const at = id.indexOf(':')
  const kind = id.slice(0, at)
  const value = id.slice(at + 1)
  if (kind === 'group') return { kind: 'group', group: value }
  if (kind === 'family') return { kind: 'family', parent: Number(value) }
  return null
}

function TabBar({
  segments,
  activeId,
  labels,
  statuses,
  commands,
  running,
  presets,
  onSelect,
  onClose,
  onCloseGroup,
  onAddGroup,
  onSort,
  onDetach,
  onAdd,
  onOpenBrowser,
  onOpenWorkflows,
  onOpenReviews,
  onSplit,
  onSplitWithPreset,
  onSplitWithBrowser,
  getSplitMenuPosition,
  onToggleCommand,
  onAddCommand,
  onRemoveCommand,
  canSplit
}: TabBarProps): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [menu, setMenu] = useState<{ item: CommandItem; x: number; y: number } | null>(null)
  const [splitMenu, setSplitMenu] = useState<{ x: number; y: number } | null>(null)
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null)
  const [groupMenu, setGroupMenu] = useState<{
    ids: number[]
    preset?: Preset
    x: number
    y: number
  } | null>(null)
  const [tabMenu, setTabMenu] = useState<{
    id: number
    x: number
    y: number
  } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [toggledFamilies, setToggledFamilies] = useState<Set<number>>(new Set())
  const lanes = useGroupPalette()

  const sortPointerDown = usePointerSort((list, from, to, count) => {
    const target = sortListOf(list)
    if (target) onSort(target, from, to, count)
  })

  const placement = useMemo(() => {
    const result = new Map<number, { group: string | null; parent: number }>()
    for (const segment of segments)
      for (const family of segment.families) {
        result.set(family.tab.id, { group: segment.group, parent: family.tab.id })
        for (const child of family.children)
          result.set(child.id, { group: segment.group, parent: family.tab.id })
      }
    return result
  }, [segments])

  const activePlace = typeof activeId === 'number' ? placement.get(activeId) : undefined

  const [lastActiveId, setLastActiveId] = useState(activeId)
  if (activeId !== lastActiveId) {
    setLastActiveId(activeId)
    const before = typeof lastActiveId === 'number' ? placement.get(lastActiveId) : undefined
    if (before?.parent !== activePlace?.parent) {
      const next = new Set(toggledFamilies)
      if (before) next.delete(before.parent)
      if (activePlace) next.delete(activePlace.parent)
      if (next.size !== toggledFamilies.size) setToggledFamilies(next)
    }
    const group = activePlace?.group
    if (group != null && collapsedGroups.has(group)) {
      const next = new Set(collapsedGroups)
      next.delete(group)
      setCollapsedGroups(next)
    }
  }

  const toggleGroup = (group: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }

  const toggleFamily = (id: number): void => {
    setToggledFamilies((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const icon = (tab: BarTab): React.JSX.Element | null => {
    if (tab.kind === 'shell') {
      const status = statuses[tab.id]
      return status && status !== 'idle' && activeId !== tab.id ? (
        <span className={`tab-status tab-status-${status}`} />
      ) : null
    }
    if (tab.kind === 'file') {
      const { glyph, color } = fileIcon(labels[tab.id] ?? '')
      return (
        <span className="tab-kind tab-kind-file" style={color ? { color } : undefined}>
          {glyph}
        </span>
      )
    }
    return <span className="tab-kind">{kindIcons[tab.kind]}</span>
  }

  const renderTab = (
    tab: BarTab,
    options: { child?: boolean; family?: BarFamily; expanded?: boolean } = {}
  ): React.JSX.Element => {
    const { child = false, family, expanded = false } = options
    const childActive = !child && activeId !== tab.id && activePlace?.parent === tab.id
    return (
      <div
        className={`tab${child ? ' tab-child' : ''}${activeId === tab.id ? ' tab-active' : ''}${childActive ? ' tab-parent-active' : ''}`}
        data-sort-grip=""
        data-sort-item={child ? '' : undefined}
        onClick={() => onSelect(tab.id)}
        onContextMenu={(e) => {
          if (!child) return
          e.preventDefault()
          e.stopPropagation()
          setTabMenu({ id: tab.id, x: e.clientX, y: e.clientY })
        }}
      >
        {icon(tab)}
        <span className="tab-label">{labels[tab.id] ?? `Session ${tab.id}`}</span>
        {family && family.children.length > 0 && (
          <button
            className={`tab-children-count${expanded ? ' tab-children-open' : ''}`}
            data-sort-ignore=""
            onClick={(e) => {
              e.stopPropagation()
              toggleFamily(tab.id)
            }}
            title={expanded ? 'Hide tabs' : `Show ${family.children.length} tabs`}
          >
            {expanded ? '\u{f104}' : `+${family.children.length}`}
          </button>
        )}
        <button
          className="tab-close"
          data-sort-ignore=""
          onClick={(e) => {
            e.stopPropagation()
            onClose(tab.id)
          }}
          title={child || tab.kind !== 'shell' ? 'Close tab' : 'Close session'}
        >
          {'\u{ea76}'}
        </button>
      </div>
    )
  }

  const renderFamily = (family: BarFamily): React.JSX.Element => {
    const id = family.tab.id
    const expanded =
      family.children.length > 0 && (activePlace?.parent === id) !== toggledFamilies.has(id)
    return (
      <div className="tab-family" data-sort-item="" key={id}>
        {renderTab(family.tab, { family, expanded })}
        {expanded && (
          <div className="tab-children" data-sort-list={`family:${id}`}>
            {family.children.map((child) => (
              <Fragment key={child.id}>{renderTab(child, { child: true })}</Fragment>
            ))}
          </div>
        )}
      </div>
    )
  }

  const renderGroup = (segment: BarSegment & { group: string }): React.JSX.Element => {
    const style = {
      '--tab-group': repoColor(segment.color ?? segment.group, lanes)
    } as React.CSSProperties
    const ids = segment.families.flatMap((f) => [f.tab.id, ...f.children.map((c) => c.id)])
    const preset = segment.families.find((f) => f.preset != null)?.preset
    const onGroupContextMenu = (e: React.MouseEvent): void => {
      e.preventDefault()
      setGroupMenu({ ids, preset, x: e.clientX, y: e.clientY })
    }
    if (collapsedGroups.has(segment.group)) {
      return (
        <button
          key={segment.group}
          className="tab-group-collapsed"
          style={style}
          data-sort-item=""
          data-sort-grip=""
          onClick={() => toggleGroup(segment.group)}
          onContextMenu={onGroupContextMenu}
          title={`${ids.length} tabs (click to expand, drag to reorder)`}
        />
      )
    }
    return (
      <div
        key={segment.group}
        className="tab-group"
        style={style}
        data-sort-item=""
        data-sort-list={`group:${segment.group}`}
        onContextMenu={onGroupContextMenu}
      >
        <button
          className="tab-group-toggle"
          data-sort-grip=""
          onClick={() => toggleGroup(segment.group)}
          title="Collapse group (drag to reorder)"
        />
        {segment.families.map(renderFamily)}
      </div>
    )
  }

  const submit = (): void => {
    const command = draft.trim()
    if (command) onAddCommand?.(command)
    setDraft('')
    setAdding(false)
  }

  const cancel = (): void => {
    setDraft('')
    setAdding(false)
  }

  const removeCommand = (item: CommandItem): void => {
    setMenu(null)
    if (running[item.runKey] != null) onToggleCommand(item)
    onRemoveCommand(item)
  }

  return (
    <div className="tabbar">
      <button
        className={`tab-home${activeId === 'home' ? ' tab-active' : ''}`}
        onMouseDown={keepFocus}
        onClick={() => onSelect('home')}
        title="Home"
      >
        {'\u{f13b1}'}
      </button>
      <button
        className={`tab-workflows${activeId === 'workflows' ? ' tab-active' : ''}`}
        onMouseDown={keepFocus}
        onClick={onOpenWorkflows}
        title="Workspaces"
      >
        {'\u{f52e}'}
      </button>
      <button
        className={`tab-workflows tab-reviews${activeId === 'reviews' ? ' tab-active' : ''}`}
        onMouseDown={keepFocus}
        onClick={onOpenReviews}
        title="Reviews"
      >
        {'\u{f407}'}
      </button>
      <div
        className="tab-list"
        data-sort-list="top"
        onPointerDown={sortPointerDown}
        onWheel={(e) => {
          if (e.deltaY === 0) return
          e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {segments.map((segment) =>
          segment.group == null
            ? renderFamily(segment.families[0])
            : renderGroup({ ...segment, group: segment.group })
        )}
      </div>
      <button
        className="tab-add"
        onClick={onAdd}
        onContextMenu={(e) => {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          setAddMenu({ x: r.left, y: r.bottom + 4 })
        }}
        title="New session (right-click for more)"
      >
        +
      </button>
      <button
        className="tab-command-add"
        onMouseDown={(e) => {
          if (adding) e.preventDefault()
        }}
        onClick={() => (adding ? submit() : setAdding(true))}
        disabled={!onAddCommand}
        title="Add command"
      >
        +
      </button>
      {adding && onAddCommand && (
        <form
          className="tab-command-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            className="tab-command-input"
            autoFocus
            value={draft}
            placeholder="shell command"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={cancel}
            onKeyDown={(e) => {
              if (e.key === 'Escape') cancel()
            }}
          />
        </form>
      )}
      {commands.map((item, i) => {
        const active = running[item.runKey] != null
        const label = `${item.presetName}: ${item.command}`
        return (
          <Fragment key={`${item.presetIndex}:${item.index}`}>
            {i > 0 && commands[i - 1].presetIndex !== item.presetIndex && (
              <span className="tab-command-divider" />
            )}
            <button
              className={`tab-command${active ? ' tab-command-active' : ''}`}
              onClick={() => onToggleCommand(item)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ item, x: e.clientX, y: e.clientY })
              }}
              title={active ? `Stop: ${label}` : label}
            >
              {!active ? '\u{f4b5}' : '\u{f04d}'}
            </button>
          </Fragment>
        )
      })}
      <span className="tabbar-divider" />
      <button
        className="tab-split"
        onClick={onSplit}
        onContextMenu={(e) => {
          e.preventDefault()
          if (!canSplit) return
          setSplitMenu(getSplitMenuPosition(e.currentTarget.getBoundingClientRect()))
        }}
        disabled={!canSplit}
        title="Split terminal (right-click for presets)"
      >
        {'\u{eb56}'}
      </button>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button className="context-menu-item" onClick={() => removeCommand(menu.item)}>
            Remove “{menu.item.command}” from {menu.item.presetName}
          </button>
        </ContextMenu>
      )}
      {tabMenu && (
        <ContextMenu x={tabMenu.x} y={tabMenu.y} onClose={() => setTabMenu(null)}>
          <button
            className="context-menu-item context-menu-item--action"
            onClick={() => {
              onDetach(tabMenu.id)
              setTabMenu(null)
            }}
          >
            Move out of session
          </button>
        </ContextMenu>
      )}
      {groupMenu && (
        <ContextMenu x={groupMenu.x} y={groupMenu.y} onClose={() => setGroupMenu(null)}>
          {groupMenu.preset && (
            <button
              className="context-menu-item context-menu-item--action"
              onClick={() => {
                onAddGroup(groupMenu.preset!)
                setGroupMenu(null)
              }}
            >
              New tab
            </button>
          )}
          <button
            className="context-menu-item context-menu-item--action"
            onClick={() => {
              onCloseGroup(groupMenu.ids)
              setGroupMenu(null)
            }}
          >
            Close all
          </button>
        </ContextMenu>
      )}
      {addMenu && (
        <ContextMenu x={addMenu.x} y={addMenu.y} onClose={() => setAddMenu(null)}>
          <button
            className="context-menu-item context-menu-item--action"
            onClick={() => {
              onOpenBrowser()
              setAddMenu(null)
            }}
          >
            New browser tab
          </button>
        </ContextMenu>
      )}
      {splitMenu && (
        <ContextMenu x={splitMenu.x} y={splitMenu.y} onClose={() => setSplitMenu(null)}>
          <button
            className="context-menu-item context-menu-item--action"
            onClick={() => {
              onSplitWithBrowser()
              setSplitMenu(null)
            }}
          >
            <span className="context-menu-icon">{'\u{f0ac}'}</span> Split with browser
          </button>
          {presets.map((preset, i) => (
            <button
              key={i}
              className="context-menu-item context-menu-item--action"
              onClick={() => {
                onSplitWithPreset(preset)
                setSplitMenu(null)
              }}
            >
              Split with {preset.name}
            </button>
          ))}
        </ContextMenu>
      )}
    </div>
  )
}

export default memo(TabBar)

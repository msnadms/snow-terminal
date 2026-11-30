import { useEffect, useRef, useState } from 'react'
import { basename } from '../format'
import type { PresetGroup } from '../presetGroups'
import { projectIcon, projectLabel, type ChildIcon, type ProjectShape } from '../projectIcons'
import { repoColor } from '../repoColor'
import { useGitColors } from '../useGitColors'
import type { Preset } from '../useSnowconfig'
import AddPresetDialog from './AddPresetDialog'
import ContextMenu from './ContextMenu'
import HooksPrompt from './HooksPrompt'
import SnowFall from './SnowFall'
import StartupCommandDialog from './StartupCommandDialog'
import ThemeSelect from './ThemeSelect'
import WorktreeSetupDialog from './WorktreeSetupDialog'

interface HomePageProps {
  active: boolean
  presets: Preset[]
  groups: PresetGroup[]
  ready: boolean
  name: string | null
  theme: string
  error: string | null
  hooksPrompted: boolean
  startupCommand: string | null
  onOpenPreset: (preset: Preset) => void
}

function chooseGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

const maxChildIcons = 9
const maxGroupColumns = 4
const maxGridColumns = 8
const cardWidth = 112
const cardGap = 16
const presetsWidthShare = 0.94

function columnsThatFit(width: number): number {
  return Math.max(1, Math.floor((width * presetsWidthShare + cardGap) / (cardWidth + cardGap)))
}

function groupTitle(group: PresetGroup): string {
  if (group.kind === 'repo') return group.name
  if (group.kind === 'multi') return 'Multi-repo'
  return 'Folders'
}

function PresetIcon({
  shape,
  icons
}: {
  shape: ProjectShape | undefined
  icons: ChildIcon[]
}): React.JSX.Element {
  if (!shape) return <span className="home-preset-icon" />
  if (shape.children.length > 0 || icons.length > 1) {
    const overflow = icons.length > maxChildIcons
    const shown = overflow ? icons.slice(0, maxChildIcons - 1) : icons
    const cells = shown.length + (overflow ? 1 : 0)
    const columns = cells <= 1 ? 1 : cells <= 4 ? 2 : 3
    return (
      <span className={`home-preset-icon home-preset-icon-grid home-preset-icon-grid-${columns}`}>
        {shown.map((child) => (
          <span
            key={child.label}
            className="home-preset-glyph"
            style={{ color: child.icon.color }}
            title={`${child.label}: ${child.repos.join(', ')}`}
          >
            {child.icon.glyph}
          </span>
        ))}
        {overflow && (
          <span className="home-preset-glyph home-preset-glyph-more">
            {`+${icons.length - shown.length}`}
          </span>
        )}
      </span>
    )
  }
  const repo = !!shape.repo
  const icon = projectIcon(shape.kind, repo)
  return (
    <span
      className="home-preset-icon"
      style={{ color: icon.color }}
      title={projectLabel(shape.kind, repo)}
    >
      {icon.glyph}
    </span>
  )
}

function HomePage({
  active,
  presets,
  groups,
  ready,
  name: greetingName,
  theme,
  error,
  hooksPrompted,
  startupCommand,
  onOpenPreset
}: HomePageProps): React.JSX.Element {
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null)
  const [editing, setEditing] = useState<{ index: number; preset: Preset } | null>(null)
  const [setup, setSetup] = useState<Preset | null>(null)
  const [adding, setAdding] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(maxGridColumns)

  useEffect(() => {
    const content = contentRef.current
    if (!content) return
    const observer = new ResizeObserver(() => {
      if (content.clientWidth > 0) setFit(columnsThatFit(content.clientWidth))
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const groupColumns = Math.min(maxGroupColumns, fit)

  const toggleDefault = (index: number, isDefault: boolean): void => {
    window.api.snowconfig.setDefault(isDefault ? -1 : index)
  }

  const removePreset = (index: number): void => {
    setMenu(null)
    window.api.snowconfig.removePreset(index)
  }

  const addSplit = (index: number, name: string): void => {
    setMenu(null)
    window.api.snowconfig.addSplit(index, name)
  }

  const removeSplit = (index: number): void => {
    setMenu(null)
    window.api.snowconfig.removeSplit(index)
  }

  const startEdit = (index: number): void => {
    setMenu(null)
    const preset = presets[index]
    if (preset) setEditing({ index, preset })
  }

  const openSetup = (index: number): void => {
    setMenu(null)
    setSetup(presets[index] ?? null)
  }

  const lanes = useGitColors()?.lanes

  const groupOffsets = groups.reduce<number[]>(
    (offsets, group, i) => [...offsets, offsets[i] + group.entries.length],
    [0]
  )

  const addSection = (
    <section className="home-group home-group-add">
      <div className="home-group-title" aria-hidden="true">
        New
      </div>
      <div className="home-group-cards">
        <button
          type="button"
          className="home-preset-add"
          style={{ '--card-index': groupOffsets[groups.length] } as React.CSSProperties}
          disabled={!!error}
          onClick={() => setAdding(true)}
          aria-label="Add preset"
          title="Add preset"
        >
          +
        </button>
      </div>
    </section>
  )

  const renderGroup = (group: PresetGroup, groupIndex: number): React.JSX.Element => {
    return (
      <section
        key={group.key}
        className={`home-group home-group-${group.kind}`}
        style={
          {
            '--home-cols': Math.min(group.entries.length, groupColumns),
            '--home-rows': Math.ceil(group.entries.length / groupColumns),
            ...(group.kind === 'repo' ? { '--home-group': repoColor(group.root, lanes) } : {})
          } as React.CSSProperties
        }
      >
        <div className="home-group-title" title={group.kind === 'repo' ? group.root : undefined}>
          <span className="home-group-name">{groupTitle(group)}</span>
        </div>
        <div className="home-group-cards">
          {group.entries.map(({ preset, index: i, shape, icons }, position) => (
            <div
              key={i}
              className="home-preset"
              style={{ '--card-index': groupOffsets[groupIndex] + position } as React.CSSProperties}
              onContextMenu={(e) => {
                if (error) return
                e.preventDefault()
                setMenu({ index: i, x: e.clientX, y: e.clientY })
              }}
            >
              <button
                className="home-preset-open"
                onClick={() => onOpenPreset(preset)}
                title={preset.cwd}
              >
                <PresetIcon shape={shape} icons={icons} />
                <span className="home-preset-name">{preset.name}</span>
                <span className="home-preset-cwd">
                  {basename(preset.cwd)}
                  {preset.splits && preset.splits.length > 0 && (
                    <span
                      className="home-preset-splits"
                      title={`Opens as splits: ${preset.splits.join(', ')}`}
                    >
                      {`+${preset.splits.length}`}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                className={`home-preset-default${preset.default ? ' home-preset-default-on' : ''}`}
                aria-pressed={!!preset.default}
                disabled={!!error}
                onClick={() => toggleDefault(i, !!preset.default)}
                title="Open with the new-tab button"
              >
                {preset.default ? '\u{f005}' : '\u{f006}'}
              </button>
            </div>
          ))}
        </div>
      </section>
    )
  }

  const cards = groups.reduce((sum, group) => sum + group.entries.length, 1)
  const widest = groups.reduce(
    (max, group) => Math.max(max, Math.min(group.entries.length, groupColumns)),
    1
  )
  const span = Math.min(
    Math.max(widest, Math.ceil(Math.sqrt(cards * 2))),
    cards,
    maxGridColumns,
    fit
  )

  return (
    <div className="home-page" style={{ display: active ? 'flex' : 'none' }}>
      <SnowFall active={active} />
      <ThemeSelect value={theme} onChange={(name) => window.api.snowconfig.setTheme(name)} />
      <button
        className="home-config"
        onClick={() => window.api.snowconfig.openConfigDir()}
        title="Open ~/.config/snow"
      >
        <span className="home-config-icon">{'\u{f07b}'}</span>
        <span>config</span>
      </button>
      <div className={`home-content${ready ? ' home-content-ready' : ''}`} ref={contentRef}>
        <div className="home-title">
          {greetingName ? `${chooseGreeting()}, ${greetingName}` : 'snow'}
        </div>
        {error && (
          <div className="home-error">
            <div className="home-error-title">
              Presets are not editable until this file is fixed
            </div>
            <pre className="home-error-detail">{error}</pre>
          </div>
        )}
        <HooksPrompt prompted={hooksPrompted} />
        <div className="home-presets" style={{ '--home-span': span } as React.CSSProperties}>
          {groups.map(renderGroup)}
          {addSection}
        </div>
      </div>
      {menu && presets[menu.index] && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button className="context-menu-item" onClick={() => startEdit(menu.index)}>
            Edit startup command…
          </button>
          <button className="context-menu-item" onClick={() => openSetup(menu.index)}>
            Workspace setup…
          </button>
          <div className="context-menu-label">Add split</div>
          {presets.map((preset, i) => (
            <div key={i} className="context-menu-row">
              <button
                className="context-menu-item context-menu-subitem"
                onClick={() => addSplit(menu.index, preset.name)}
              >
                {preset.name}
              </button>
              {preset.hidden && (
                <button
                  className="context-menu-item context-menu-remove"
                  onClick={() => removePreset(i)}
                  title={`Remove “${preset.name}”`}
                >
                  
                </button>
              )}
            </div>
          ))}
          {(presets[menu.index].splits?.length ?? 0) > 0 && (
            <button className="context-menu-item" onClick={() => removeSplit(menu.index)}>
              Remove last split
            </button>
          )}
          <button className="context-menu-item" onClick={() => removePreset(menu.index)}>
            Remove “{presets[menu.index].name}”
          </button>
        </ContextMenu>
      )}
      {adding && (
        <AddPresetDialog presets={presets} error={error} onDismiss={() => setAdding(false)} />
      )}
      {editing && (
        <StartupCommandDialog
          preset={editing.preset}
          index={editing.index}
          fallback={startupCommand ?? 'claude'}
          error={error}
          onDismiss={() => setEditing(null)}
        />
      )}
      {setup && (
        <WorktreeSetupDialog
          cwd={setup.cwd}
          presetName={setup.name}
          onDismiss={() => setSetup(null)}
        />
      )}
    </div>
  )
}

export default HomePage

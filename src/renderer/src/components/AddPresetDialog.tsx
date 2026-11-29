import { useEffect, useId, useRef, useState } from 'react'
import { basename } from '../format'
import type { Preset } from '../useSnowconfig'
import GitDialog from './GitDialog'

interface AddPresetDialogProps {
  presets: Preset[]
  error: string | null
  onDismiss: () => void
}

function AddPresetDialog({ presets, error, onDismiss }: AddPresetDialogProps): React.JSX.Element {
  const formId = useId()
  const [name, setName] = useState('')
  const [cwd, setCwd] = useState('')
  const [startupCommand, setStartupCommand] = useState('')
  const [hidden, setHidden] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  const chooseFolder = async (): Promise<void> => {
    const dir = await window.api.snowconfig.chooseDir()
    if (!dir) return
    setCwd(dir)
    if (!name.trim() || (cwd && name === basename(cwd))) setName(basename(dir))
    requestAnimationFrame(() => nameRef.current?.focus())
  }

  const trimmedName = name.trim()
  const nameExists = presets.some((p) => p.name === trimmedName)
  const ready = !!trimmedName && !!cwd && !nameExists && !error && !saving

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!ready) return
    const trimmedStartup = startupCommand.trim()
    setSaving(true)
    setFailure(null)
    try {
      const result = await window.api.snowconfig.addPreset({
        name: trimmedName,
        cwd,
        ...(trimmedStartup ? { startupCommand: trimmedStartup } : {}),
        ...(hidden ? { hidden: true } : {})
      })
      if (result.error) setFailure(result.error)
      else onDismiss()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const problem = error
    ? `Presets are not editable until .snowconfig is fixed: ${error}`
    : failure && `.snowconfig could not be saved: ${failure}`

  const body = (
    <form id={formId} className="setup-dialog-form" onSubmit={submit}>
      <div className="setup-dialog-field">
        <span className="setup-dialog-label">Folder</span>
        <div className="preset-dialog-folder">
          <span
            className={`preset-dialog-path${cwd ? '' : ' preset-dialog-path-empty'}`}
            title={cwd || undefined}
          >
            {cwd || 'No folder chosen'}
          </span>
          <button
            type="button"
            className={`preset-dialog-icon${cwd ? ' preset-dialog-icon-on' : ''}`}
            onClick={chooseFolder}
            aria-label="Choose folder"
            title="Choose folder…"
          >
            <span className="nerd-folder">{'\u{ea80}'}</span>
          </button>
        </div>
      </div>
      <label className="setup-dialog-field">
        <span className="setup-dialog-label">Name</span>
        <input
          ref={nameRef}
          className="setup-dialog-input"
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {nameExists && (
          <span className="preset-dialog-problem">{`A preset named “${trimmedName}” already exists`}</span>
        )}
      </label>
      <label className="setup-dialog-field">
        <span className="setup-dialog-label">Startup command</span>
        <input
          className="setup-dialog-input"
          placeholder="claude"
          spellCheck={false}
          value={startupCommand}
          onChange={(e) => setStartupCommand(e.target.value)}
        />
      </label>
      <div className="preset-dialog-check">
        <button
          type="button"
          className={`preset-dialog-icon${hidden ? ' preset-dialog-icon-on' : ''}`}
          onClick={() => setHidden(!hidden)}
          aria-pressed={hidden}
          aria-label="Hidden preset"
        >
          <span className="nerd-eye">{hidden ? '\u{eae7}' : '\u{ea70}'}</span>
        </button>
        <span>
          {hidden
            ? 'Hidden — offered only when adding a split to another preset'
            : 'Visible on the home page and the split menu'}
        </span>
      </div>
      {problem && <span className="preset-dialog-problem">{problem}</span>}
    </form>
  )

  return (
    <GitDialog title="Add preset" body={body} onDismiss={onDismiss}>
      <button className="git-dialog-button" type="submit" form={formId} disabled={!ready}>
        Add
      </button>
      <button className="git-dialog-button" onClick={onDismiss}>
        Cancel
      </button>
    </GitDialog>
  )
}

export default AddPresetDialog

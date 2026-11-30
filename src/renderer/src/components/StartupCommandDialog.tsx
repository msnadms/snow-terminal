import { useEffect, useId, useRef, useState } from 'react'
import type { Preset } from '../useSnowconfig'
import GitDialog from './GitDialog'

interface StartupCommandDialogProps {
  preset: Preset
  index: number
  fallback: string
  error: string | null
  onDismiss: () => void
}

function StartupCommandDialog({
  preset,
  index,
  fallback,
  error,
  onDismiss
}: StartupCommandDialogProps): React.JSX.Element {
  const formId = useId()
  const [value, setValue] = useState(preset.startupCommand ?? '')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const ready = !error && !saving

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!ready) return
    setSaving(true)
    setFailure(null)
    try {
      const result = await window.api.snowconfig.setStartupCommand(
        index,
        preset.name,
        preset.cwd,
        value.trim()
      )
      if (result.error) setFailure(`.snowconfig could not be saved: ${result.error}`)
      else if (result.moved)
        setFailure(`${preset.name} changed in .snowconfig while this was open; reopen the dialog.`)
      else onDismiss()
    } catch (err) {
      setFailure(
        `.snowconfig could not be saved: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      setSaving(false)
    }
  }

  const problem = error ? `Presets are not editable until .snowconfig is fixed: ${error}` : failure

  const body = (
    <form id={formId} className="setup-dialog-form" onSubmit={submit}>
      <label className="setup-dialog-field">
        <span className="setup-dialog-label">Command (blank uses the default)</span>
        <input
          ref={inputRef}
          className="setup-dialog-input"
          placeholder={fallback}
          title={`Blank uses the default: ${fallback}`}
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {problem && <span className="preset-dialog-problem">{problem}</span>}
    </form>
  )

  return (
    <GitDialog title={`Startup command for ${preset.name}`} body={body} onDismiss={onDismiss}>
      <button className="git-dialog-button" type="submit" form={formId} disabled={!ready}>
        Save
      </button>
      <button className="git-dialog-button" onClick={onDismiss}>
        Cancel
      </button>
    </GitDialog>
  )
}

export default StartupCommandDialog

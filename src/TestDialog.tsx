import { Check, FlaskConical, FolderOpen, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { title, type Project } from './model'
import { automaticTests, type TestMonitor, type TestSettings } from './testMonitor'

type Props = {
  project: Project
  tests: TestMonitor
  onSave: (value: TestSettings) => Promise<void>
}

export default observer(function TestDialog({ project, tests, onSave }: Props) {
  const run = tests.runs.get(project.id)
  const saved = project.testMonitor ?? automaticTests
  const [draft, setDraft] = useState<TestSettings>(() => ({ ...saved, disabled: undefined }))
  const [automatic, setAutomatic] = useState(!saved.path)
  const detected = !saved.path && !saved.disabled ? run?.path : undefined
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const close = () => {
    tests.dialog.id = ''
  }
  const path = draft.path.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  const invalid =
    !automatic && (!path || /^(?:\/|[a-z]:)/i.test(path) || /(^|\/)(\.\.|\.git)(\/|$)/i.test(path))
  const markers = draft.markers
  const phrases = markers ? Object.values(markers).map((s) => s.trim()) : []
  const invalidMarkers = phrases.some((s) => !s) || new Set(phrases).size !== phrases.length
  async function choose() {
    try {
      const file = await open({
        defaultPath: project.path,
        directory: false,
        title: 'Choose test log',
      })
      if (!file) return
      const normalize = (path: string) =>
        path
          .replaceAll('\\', '/')
          .replace(/^\/\/\?\/UNC\//i, '//')
          .replace(/^\/\/\?\//, '')
      const prefix = normalize(project.path).replace(/\/$/, '') + '/'
      const normalized = normalize(file)
      const parent = normalized.slice(0, prefix.length)
      const windows = /^(?:[a-z]:|\/\/)/i.test(prefix)
      if (windows ? parent.toLowerCase() !== prefix.toLowerCase() : parent !== prefix)
        return setError('Choose a log inside this project.')
      setAutomatic(false)
      setDraft({ ...draft, path: normalized.slice(prefix.length) })
      setError('')
    } catch (e) {
      setError(String(e))
    }
  }
  async function save(value: TestSettings) {
    setError('')
    setSaving(true)
    await onSave(value)
    setSaving(false)
    if (tests.dialog.id === project.id) setError('Could not save test settings. Try again.')
  }
  return (
    <form
      role="dialog"
      aria-modal="true"
      aria-labelledby="test-title"
      className="modal"
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid && !invalidMarkers && !saving)
          void save({
            ...draft,
            path: automatic ? '' : path,
            markers: markers
              ? {
                  start: markers.start.trim(),
                  passed: markers.passed.trim(),
                  failed: markers.failed.trim(),
                }
              : undefined,
          })
      }}
    >
      <header>
        <div className="stamp">
          <FlaskConical />
        </div>
        <h2 id="test-title">Test Monitor</h2>
        <span className="muted ellipsis">{title(project)}</span>
        <span className="spacer" />
        <button type="button" title="Close" onClick={close}>
          <X />
        </button>
      </header>
      <div className="formbody">
        <div>
          <div className="inline test-source">
            <label htmlFor="test-log">Test log</label>
            <span className="spacer" />
            {automatic ? (
              <small>{detected ? 'Detected automatically' : 'Automatic'}</small>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAutomatic(true)
                  setError('')
                }}
              >
                Use automatic detection
              </button>
            )}
          </div>
          <div className="inline test-path">
            <input
              id="test-log"
              autoFocus
              className="mono"
              placeholder={
                automatic ? 'Optional for tests run in Project Hub' : 'Project-relative log path'
              }
              value={automatic ? (detected ?? '') : draft.path}
              onChange={(e) => {
                setAutomatic(false)
                setDraft({ ...draft, path: e.target.value })
                setError('')
              }}
            />
            <button className="secondary" type="button" onClick={choose}>
              <FolderOpen />
              Browse…
            </button>
          </div>
          <small>
            {automatic
              ? detected
                ? 'Watching test commands and this log. Edit the path to choose a different log.'
                : saved.path || saved.disabled
                  ? 'Save to watch test commands and detect test logs automatically.'
                  : 'Project Hub watches test commands automatically. For tests run elsewhere, choose a log or let Project Hub detect one.'
              : 'Watch this log alongside test commands. Use a path relative to the project.'}
          </small>
        </div>
        <div>
          <label htmlFor="test-format" className="option">
            Log format
            <select
              id="test-format"
              value={markers ? 'custom' : 'auto'}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  markers:
                    e.target.value === 'auto' ? undefined : { start: '', passed: '', failed: '' },
                })
              }
            >
              <option value="auto">Auto-detect</option>
              <option value="custom">Custom messages</option>
            </select>
          </label>
          {markers ? (
            <div className="test-markers">
              <small>Enter a distinct phrase from each line. Matching is case-sensitive.</small>
              {(['start', 'passed', 'failed'] as const).map((key) => (
                <label className="option" key={key}>
                  {{ start: 'Running', passed: 'Passed', failed: 'Failed' }[key]}
                  <input
                    value={markers[key]}
                    onChange={(e) =>
                      setDraft({ ...draft, markers: { ...markers, [key]: e.target.value } })
                    }
                  />
                </label>
              ))}
            </div>
          ) : (
            <small>
              Reads test summaries from common runners, including Pest, Vitest and Jest.
            </small>
          )}
        </div>
        <hr />
        <label className="option">
          <div>
            Only show running or failed tests
            <small>Hide the row after a pass. Restore it from the project menu.</small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={draft.onlyActive}
            onChange={(e) => setDraft({ ...draft, onlyActive: e.target.checked })}
          />
        </label>
        <div className="option">
          Desktop notifications
          <div className="segments">
            {(['off', 'failures', 'all'] as const).map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={choice === draft.notifications}
                className={choice === draft.notifications ? 'selected' : ''}
                onClick={() => setDraft({ ...draft, notifications: choice })}
              >
                {{ off: 'Off', failures: 'Failures', all: 'All results' }[choice]}
              </button>
            ))}
          </div>
        </div>
        {(error || (draft.path && invalid)) && (
          <small role="alert">{error || 'Enter a path inside this project.'}</small>
        )}
      </div>
      <footer>
        {!saved.disabled && (
          <button
            type="button"
            disabled={saving}
            onClick={() => save({ ...saved, disabled: true })}
          >
            Stop monitoring
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={invalid || invalidMarkers || saving}>
          <Check />
          {saved.disabled ? 'Start monitoring' : 'Save'}
        </button>
      </footer>
    </form>
  )
})

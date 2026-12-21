import { Check, FlaskConical, FolderOpen, Settings2, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { title, type Project } from './model'
import type { TestMonitor, TestSettings, TestRun } from './testMonitor'
import { Elapsed, ResultIcon, resultLabel } from './TestRow'

type Props = {
  project: Project
  tests: TestMonitor
  onSave: (value: TestSettings | null) => Promise<void>
}

function Log({ run }: { run: TestRun }) {
  const ref = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [run.output])
  return (
    <>
      <div className={'test-summary inline test-' + run.phase} role="status">
        <ResultIcon phase={run.phase} />
        <strong>{resultLabel(run)}</strong>
        {run.phase === 'failed' && !!run.passed && (
          <span className="passed-count">{run.passed.toLocaleString()} passed</span>
        )}
        {run.blocked && <span className="blocked">Commit blocked</span>}
        <span className="spacer" />
        {run.suite && <small>{run.suite}</small>}
        {run.phase === 'running' ? (
          <Elapsed since={run.run} />
        ) : (
          run.duration && <small>{run.duration}</small>
        )}
      </div>
      {run.output ? (
        <pre
          tabIndex={0}
          ref={ref}
          className="test-log"
          onScroll={(event) => {
            const el = event.currentTarget
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20
          }}
        >
          {run.output}
        </pre>
      ) : (
        <div className="empty test-empty">Waiting for test output…</div>
      )}
    </>
  )
}

export default observer(function TestDialog({ project, tests, onSave }: Props) {
  const run = tests.runs.get(project.id)
  const settings = tests.dialog.settings || !run
  const [draft, setDraft] = useState<TestSettings>(
    () => project.testMonitor ?? { path: '', onlyActive: false, notifications: 'failures' },
  )
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const close = () => {
    tests.dialog.id = ''
  }
  const path = draft.path.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  const invalid = !path || /^(?:\/|[a-z]:)/i.test(path) || /(^|\/)(\.\.|\.git)(\/|$)/i.test(path)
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
      setDraft({ ...draft, path: normalized.slice(prefix.length) })
      setError('')
    } catch (e) {
      setError(String(e))
    }
  }
  async function save(value: TestSettings | null) {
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
      className={'modal ' + (settings ? '' : 'test-details')}
      onSubmit={(e) => {
        e.preventDefault()
        if (!settings) return close()
        if (!invalid && !invalidMarkers && !saving)
          void save({
            ...draft,
            path,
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
        <h2 id="test-title">{settings ? 'Test Monitor' : 'Test results'}</h2>
        <span className="muted ellipsis">{title(project)}</span>
        <span className="spacer" />
        {!settings && (
          <button
            type="button"
            title="Test monitor settings"
            onClick={() => (tests.dialog.settings = true)}
          >
            <Settings2 />
          </button>
        )}
        <button type="button" title="Close" onClick={close}>
          <X />
        </button>
      </header>
      {settings ? (
        <>
          <div className="formbody">
            <div>
              <label htmlFor="test-log">Test log</label>
              <div className="inline test-path">
                <input
                  id="test-log"
                  autoFocus
                  className="mono"
                  placeholder="storage/logs/gate/pre-commit.log"
                  value={draft.path}
                  onChange={(e) => {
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
                Use a path relative to this project. Monitoring continues when minimized.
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
                        e.target.value === 'auto'
                          ? undefined
                          : { start: '', passed: '', failed: '' },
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
                <small>Recognizes Pest, PHPUnit, Vitest and Jest summaries.</small>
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
            {project.testMonitor && (
              <button type="button" disabled={saving} onClick={() => save(null)}>
                Stop monitoring
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={invalid || invalidMarkers || saving}>
              <Check />
              {project.testMonitor ? 'Save' : 'Start monitoring'}
            </button>
          </footer>
        </>
      ) : (
        <>
          <Log key={run.run} run={run} />
          <footer>
            <small title={project.testMonitor?.path} className="ellipsis mono">
              {project.testMonitor?.path}
            </small>
            <span className="spacer" />
            {!!run.modified && <small>{new Date(run.modified).toLocaleString()}</small>}
            <button className="secondary" autoFocus>
              Done
            </button>
          </footer>
        </>
      )}
    </form>
  )
})

import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import './Editor.css'
import { Folder, Terminal, FolderOpen, Plus, X, Download, Check } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import {
  basename,
  title,
  commandKey,
  imported,
  newCommand,
  type Manifest,
  type Project,
  type CommandSpec,
} from './model'
import { dependencyError, serviceError } from './services'

import { useRef, useEffect, useState } from 'react'
import { observable, toJS } from 'mobx'
export default observer(function Editor(props: {
  project: Project
  mode: 'edit' | 'rename' | 'import'
  command?: CommandSpec
  initial?: Manifest[]
  windows: boolean

  onSave: (patch: Partial<Project>) => void
  onClose: () => void
}) {
  const { project, command, windows, onSave, onClose } = props
  const nameInput = useRef<HTMLInputElement>(null)
  const [state] = useState(() =>
    observable({
      view: props.mode,
      alias: title(project),
      pattern: '',
      search: '',
      catalog: props.initial ?? ([] as Manifest[]),
      loading: false,
      selected: new Set<string>(),
      draft: {
        ...(command ?? newCommand()),
        patterns: [...(command?.patterns ?? [])],
        dependencies: [...(command?.dependencies ?? [])],
      },
    }),
  )
  const { view, alias, pattern, search, catalog, loading, selected, draft } = state
  const others = project.commands.filter((c) => c.id !== draft.id)
  const serviceIssue = serviceError(draft) || dependencyError(draft, project.commands)
  const [showService] = useState(
    () =>
      !!(
        serviceIssue ||
        draft.serviceUrl ||
        draft.description ||
        draft.readyText ||
        draft.dependencies.length
      ),
  )
  const heading =
    view === 'import'
      ? 'Import Scripts'
      : view === 'rename'
        ? 'Rename Project'
        : props.command
          ? 'Edit Command'
          : 'Add Command'
  function addPattern() {
    const p = pattern.trim()
    if (p && !draft.patterns.includes(p)) draft.patterns.push(p)
    state.pattern = ''
  }
  async function browse() {
    const folder = await open({ directory: true, defaultPath: props.project.path })
    if (folder) draft.directory = folder
  }
  async function scan() {
    state.view = 'import'
    if (props.initial) return
    state.loading = true
    try {
      state.catalog = await invoke('discover', { path: props.project.path })
    } finally {
      state.loading = false
    }
  }
  const groups = (() => {
    const keyOf = (c: CommandSpec) => commandKey(props.project.path, c)
    const saved = new Set(props.project.commands.map(keyOf))
    return catalog.map((m) => ({
      m,
      rows: m.scripts.map((entry, index) => {
        const [name, body] = entry
        const command = imported(m, entry, props.windows)
        const key = keyOf(command)
        return {
          name,
          body,
          command,
          key,
          id: JSON.stringify([m.file, m.directory, index]),
          saved: saved.has(key),
        }
      }),
    }))
  })()
  function matches(text: string) {
    return text.toLowerCase().includes(search.toLowerCase())
  }
  const visible = groups
    .map(({ m, rows }) => ({
      m,
      rows: rows.filter((r) => matches([m.file, m.directory, m.runner, r.name, r.body].join(' '))),
    }))
    .filter((g) => g.rows.length)
  const choices = (() => {
    const picked = new Map<string, CommandSpec>()
    for (const { rows } of groups) {
      for (const row of rows) {
        if (!row.saved && selected.has(row.id) && !picked.has(row.key))
          picked.set(row.key, row.command)
      }
    }
    return picked
  })()
  function submit() {
    if (view === 'rename') {
      const name = alias.trim()
      onSave({ alias: name === basename(props.project.path) ? null : name || null })
    } else if (view === 'import') {
      if (choices.size)
        onSave({
          commands: [...props.project.commands, ...choices.values()],
        })
    } else {
      addPattern()
      const c = {
        ...toJS(draft),
        description: draft.description?.trim(),
        serviceUrl: draft.serviceUrl?.trim(),
        healthPath: draft.healthPath?.trim(),
        name: draft.name.trim(),
        directory: draft.directory.trim(),
      }
      if (!c.name || !c.script.trim() || serviceIssue) return
      onSave({
        commands: props.command
          ? props.project.commands.map((old) => (old.id === c.id ? c : old))
          : [...props.project.commands, c],
      })
    }
  }
  useEffect(() => {
    nameInput.current?.select()
    if (view === 'import') void scan()
  }, [])
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      className={clsx('modal', { narrow: view === 'rename' })}
    >
      <header>
        <div className="stamp">
          {view === 'import' ? <Download /> : view === 'rename' ? <Folder /> : <Terminal />}
        </div>
        <h2>{heading}</h2>
        <div className="spacer" />
        <Folder />
        <span title={project.path} className="muted ellipsis">
          {view === 'rename' ? basename(project.path) : title(project)}
        </span>
      </header>
      {view === 'rename' ? (
        <div className="formbody">
          <label>
            Display name
            <input
              ref={nameInput}
              value={alias ?? ''}
              onChange={(event) => {
                state.alias = event.target.value
              }}
              placeholder={basename(project.path)}
            />
          </label>
          <small>Only the name in Project Hub changes. Your folder stays in place.</small>
        </div>
      ) : view === 'edit' ? (
        <div className="formbody">
          <label>
            Name
            <input
              ref={nameInput}
              value={draft.name ?? ''}
              onChange={(event) => {
                draft.name = event.target.value
              }}
              placeholder="Dev Environment"
            />
          </label>
          <label>
            Command
            <textarea
              value={draft.script ?? ''}
              onChange={(event) => {
                draft.script = event.target.value
              }}
              placeholder={windows ? 'npm run dev' : 'php artisan dev'}
              rows={2}
              spellCheck={false}
            />
          </label>
          <label>
            Working directory{' '}
            <div className="inline">
              <input
                placeholder={project.path}
                value={draft.directory ?? ''}
                onChange={(event) => {
                  draft.directory = event.target.value
                }}
                className="mono"
              />
              <button type="button" onClick={browse} className="secondary">
                <FolderOpen />
                Choose…
              </button>
            </div>
          </label>
          <hr />
          <label className="option">
            <div>
              Auto-start<small>Run when Project Hub opens.</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={draft.autoStart}
              onChange={(event) => {
                draft.autoStart = event.target.checked
              }}
            />
          </label>
          <label className="option">
            <div>
              Auto-restart<small>Restart after exit unless stopped manually.</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={draft.autoRestart}
              onChange={(event) => {
                draft.autoRestart = event.target.checked
              }}
            />
          </label>
          <div className="option">
            Notifications{' '}
            <div className="segments">
              {(['All', 'Important', 'None'] as const).map((level) => (
                <button
                  type="button"
                  onClick={() => {
                    draft.notifications = level
                  }}
                  className={clsx({ selected: draft.notifications === level })}
                  key={level}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>
          <hr />
          <details open={showService} className="service">
            <summary>Service & dependencies</summary>
            <label>
              Description
              <input
                value={draft.description ?? ''}
                onChange={(event) => {
                  draft.description = event.target.value
                }}
                placeholder="Processes queued emails"
              />
            </label>
            <label>
              Service URL
              <input
                value={draft.serviceUrl ?? ''}
                onChange={(event) => {
                  draft.serviceUrl = event.target.value
                }}
                placeholder="http://localhost:8000"
              />
            </label>
            <label>
              Health check path
              <input
                value={draft.healthPath ?? ''}
                onChange={(event) => {
                  draft.healthPath = event.target.value
                }}
                placeholder="/health"
              />
              <small>Checks for an HTTP 2xx response while the command runs.</small>
            </label>
            <label>
              Ready when output contains
              <input
                value={draft.readyText ?? ''}
                onChange={(event) => {
                  draft.readyText = event.target.value
                }}
                placeholder="Server running"
              />
              <small>If you set both checks, both must pass.</small>
            </label>
            {others.length ? (
              <>
                <p>Start these commands first</p>
                {others.map((other) => (
                  <label key={other.id} className="option">
                    <span title={other.script} className="ellipsis">
                      {other.name}
                    </span>
                    <input
                      type="checkbox"
                      checked={draft.dependencies.includes(other.id)}
                      onChange={(event) => {
                        draft.dependencies = event.target.checked
                          ? [...draft.dependencies, other.id]
                          : draft.dependencies.filter((id) => id !== other.id)
                      }}
                      value={other.id}
                    />
                  </label>
                ))}
              </>
            ) : null}
            {serviceIssue ? <small role="alert">{serviceIssue}</small> : null}
          </details>
          <hr />
          <label>
            File watching
            <small>Restart when matching files change in the working directory.</small>
            <div className="inline">
              <input
                placeholder="src/**/*.ts"
                value={pattern ?? ''}
                onChange={(event) => {
                  state.pattern = event.target.value
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  addPattern()
                }}
                className="mono"
              />
              <button
                type="button"
                disabled={!pattern.trim()}
                onClick={addPattern}
                className="secondary"
              >
                <Plus />
                Add
              </button>
            </div>
          </label>
          {draft.patterns.length ? (
            <div className="inline wrap">
              {draft.patterns.map((p, i) => (
                <button
                  type="button"
                  onClick={() => draft.patterns.splice(i, 1)}
                  className="secondary mono"
                  key={p}
                >
                  {p}
                  <X />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="formbody imports">
          <input
            value={search ?? ''}
            onChange={(event) => {
              state.search = event.target.value
            }}
            placeholder="Filter scripts"
            aria-label="Filter scripts"
          />
          {!visible.length ? (
            <div className="empty">
              {loading
                ? 'Reading scripts…'
                : catalog.length
                  ? 'No matching scripts'
                  : 'No scripts found in T3 Code, VS Code tasks, package.json or composer.json.'}
            </div>
          ) : null}
          {visible.map(({ m, rows }) => (
            <section key={m.directory + m.file}>
              <div className="option">
                <b className="ellipsis">{[m.directory, m.file].filter(Boolean).join('/')}</b>
                {m.file === 'package.json' ? (
                  <select
                    aria-label="Package manager"
                    value={m.runner ?? ''}
                    onChange={(event) => {
                      m.runner = event.target.value
                    }}
                  >
                    {['npm', 'bun', 'pnpm', 'yarn'].map((runner) => (
                      <option key={runner}>{runner}</option>
                    ))}
                  </select>
                ) : null}
              </div>
              {rows.map((r) => (
                <label key={r.id} className="script">
                  <input
                    type="checkbox"
                    checked={selected.has(r.id)}
                    onChange={(event) => {
                      if (event.target.checked) selected.add(r.id)
                      else selected.delete(r.id)
                    }}
                    value={r.id}
                    disabled={r.saved || (choices.has(r.key) && !selected.has(r.id))}
                  />
                  <div className="ellipsis">
                    <b>{r.name}</b>
                    <small title={r.body} className="mono ellipsis">
                      {r.body}
                    </small>
                    {r.command.directory !== m.directory && (
                      <small className="ellipsis" title={r.command.directory}>
                        Working directory · {r.command.directory}
                      </small>
                    )}
                  </div>
                  <span className="spacer" />
                  {r.saved ? (
                    <small>Added</small>
                  ) : choices.has(r.key) && !selected.has(r.id) ? (
                    <small>Selected elsewhere</small>
                  ) : null}
                </label>
              ))}
            </section>
          ))}
        </div>
      )}
      <footer>
        {view === 'rename' ? (
          <button
            type="button"
            onClick={() => {
              state.alias = basename(project.path)
            }}
          >
            Use Folder Name
          </button>
        ) : view === 'edit' && !command ? (
          <button type="button" onClick={scan}>
            <Download />
            Import Scripts…
          </button>
        ) : (
          <small>
            {view === 'import' ? 'Scripts stay stopped until you run them.' : 'Stored locally'}
          </small>
        )}
        <span className="spacer" />
        <button type="button" onClick={() => onClose()} className="secondary">
          Cancel
        </button>
        <button
          disabled={
            view === 'import'
              ? !choices.size
              : view === 'edit' && (!draft.script.trim() || !draft.name.trim() || !!serviceIssue)
          }
          className="primary"
        >
          <Check />
          {view === 'import'
            ? 'Import ' + (choices.size || '')
            : view === 'edit' && !command
              ? 'Add Command'
              : 'Save'}
        </button>
      </footer>
    </form>
  )
})

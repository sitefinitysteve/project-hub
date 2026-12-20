import clsx from 'clsx'
import './AgentSettings.css'
import { copyPreview } from './clipboard'
import { invoke } from '@tauri-apps/api/core'
import { Check, Copy, Plug } from 'lucide-react'
import { accessKey, accessOf, connectionPrompt, type Access } from './agents'
import { title, type Project } from './model'

import { useEffect, useState, useRef } from 'react'
export default function AgentSettings({
  projects,
  onClose,
  onSave,
}: {
  projects: Project[]
  onClose: () => void
  onSave: () => void
}) {
  const [modes, setModes] = useState(() => new Map(projects.map((p) => [p.id, accessOf(p)])))
  const shared = [...modes.values()].some((mode) => mode !== 'off')
  const clients = ['Codex', 'Claude Code', 'Cursor', 'CLI']
  const [manual, setManual] = useState(false)
  const [client, setClient] = useState(clients[0])
  const [path, setPath] = useState('')
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')
  const preview = useRef<HTMLTextAreaElement>(null)
  const snippet = (() => {
    if (!path) return ''
    if (!manual) return connectionPrompt(path)
    const exe = JSON.stringify(path)
    const shell = "'" + path.replaceAll("'", "'\\''") + "'"
    switch (client) {
      case 'Codex':
        return '[mcp_servers.project_hub]\ncommand = ' + exe + '\nargs = ["mcp"]'
      case 'CLI':
        return (
          (navigator.userAgent.includes('Windows')
            ? "& '" + path.replaceAll("'", "''") + "'"
            : shell) + ' projects --json'
        )
      default:
        return JSON.stringify(
          { mcpServers: { project_hub: { command: path, args: ['mcp'] } } },
          null,
          2,
        )
    }
  })()
  const hint =
    client === 'CLI'
      ? 'Run this in your terminal. Add the folder containing ph to PATH to use it by name.'
      : client === 'Codex'
        ? 'Add this to ~/.codex/config.toml.'
        : client === 'Cursor'
          ? 'Merge this into ~/.cursor/mcp.json.'
          : 'Merge this into your project’s .mcp.json. Keep machine-specific paths out of Git.'

  useEffect(() => {
    void invoke<string>('agent_path').then(setPath, (e) => setError(String(e)))
  }, [])
  function setMode(id: string, e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value
    if (value === 'off' || value === 'read' || value === 'control')
      setModes((prev) => new Map(prev).set(id, value))
  }
  function save() {
    for (const p of projects) {
      const mode: Access = modes.get(p.id) ?? 'off'
      if (mode === 'off') localStorage.removeItem(accessKey(p))
      else localStorage.setItem(accessKey(p), mode)
    }
    onSave()
  }

  async function copy() {
    setError('')
    try {
      await copyPreview(preview.current)
      setCopied(snippet)
    } catch (e) {
      setError(String(e))
    }
  }

  return (
    <form
      role="dialog"
      aria-labelledby="agent-title"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
      className="modal agent-settings"
    >
      <header>
        <div className="stamp">
          <Plug />
        </div>
        <h2 id="agent-title">AI Agents</h2>
      </header>
      <div className="formbody">
        <div>
          Project access
          <small>
            Read-only shares paths, status, Git changes and terminal output with local clients. Logs
            may contain secrets. Control also lets clients run, stop and restart any saved command
            and its dependencies.
          </small>
        </div>
        {!projects.length ? <small>Add a project to enable access.</small> : null}
        {projects.map((p) => (
          <label key={p.id} className="option">
            <div className="ellipsis">
              {title(p)}
              <small title={p.path} className="ellipsis">
                {p.path}
              </small>
            </div>
            <select value={modes.get(p.id)} onChange={(event) => setMode(p.id, event)}>
              <option value="off">Off</option>
              <option value="read">Read-only</option>
              <option value="control">Control</option>
            </select>
          </label>
        ))}
        <hr />
        <div className="option">
          Connect a client{' '}
          <div className="segments">
            <button
              type="button"
              aria-pressed={!manual}
              onClick={() => setManual(false)}
              className={clsx({ selected: !manual })}
            >
              Tell your agent
            </button>
            <button
              type="button"
              aria-pressed={manual}
              onClick={() => setManual(true)}
              className={clsx({ selected: manual })}
            >
              Manual setup
            </button>
          </div>
        </div>
        {manual ? (
          <>
            <div className="segments">
              {clients.map((item) => (
                <button
                  type="button"
                  key={item}
                  aria-pressed={client === item}
                  onClick={() => setClient(item)}
                  className={clsx({ selected: client === item })}
                >
                  {item}
                </button>
              ))}
            </div>
            <small>{hint} Keep Project Hub open while connected.</small>
          </>
        ) : (
          <small>
            {!shared ? <>Set a project to Read-only first. </> : null} Copy the prompt, click Save,
            then paste it into your agent’s chat on this computer. Keep Project Hub open during the
            test.
          </small>
        )}
        <textarea
          key={snippet}
          ref={preview}
          value={snippet}
          readOnly
          rows={manual ? 5 : 8}
          aria-label={manual ? 'Client setup' : 'Agent prompt'}
          spellCheck={false}
          className={clsx({ prompt: !manual })}
        />
        {error ? <small role="alert">{error}</small> : null}
      </div>
      <footer>
        <button type="button" onClick={copy} disabled={!path}>
          {copied && copied === snippet ? <Check /> : <Copy />}{' '}
          {copied && copied === snippet ? 'Copied' : manual ? 'Copy setup' : 'Copy prompt'}
        </button>
        <span className="spacer" />
        <button type="button" onClick={() => onClose()} className="secondary">
          Cancel
        </button>
        <button className="primary">
          <Check />
          Save
        </button>
      </footer>
    </form>
  )
}

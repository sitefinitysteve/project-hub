import { open } from '@tauri-apps/plugin-dialog'
import { Check, ExternalLink, Folder, RotateCcw } from 'lucide-react'
import { appName, appTargets, title, type Project } from './model'

import { useState } from 'react'
type Target = (typeof appTargets)[number]
type Apps = Pick<Project, Target>

export default function OpenInSettings({
  project,
  windows,
  onSave,
  onClose,
}: {
  project: Project
  windows: boolean
  onSave: (apps: Apps) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Apps>({
    editorApp: project.editorApp ?? null,
    fileManagerApp: project.fileManagerApp ?? null,
  })
  const labels = { editorApp: 'Editor', fileManagerApp: 'File manager' }
  async function choose(target: Target) {
    const path = await open({
      title: 'Choose ' + labels[target].toLowerCase(),
      defaultPath: windows ? draft[target] || undefined : '/Applications',
      filters: [{ name: 'Applications', extensions: [windows ? 'exe' : 'app'] }],
    })
    if (path) setDraft((prev) => ({ ...prev, [target]: path }))
  }
  return (
    <form
      role="dialog"
      aria-labelledby="apps-heading"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(draft)
      }}
      className="modal narrow"
    >
      <header>
        <div className="stamp">
          <ExternalLink />
        </div>
        <h2 id="apps-heading">Configure Open In</h2>
        <span className="spacer" />
        <Folder />
        <span title={project.path} className="muted ellipsis">
          {title(project)}
        </span>
      </header>
      <div className="formbody">
        {appTargets.map((target) => (
          <div key={target} className="option">
            <div title={draft[target] || undefined} className="ellipsis">
              {labels[target]}{' '}
              <small className="ellipsis">
                {appName(draft, target, windows)}
                {draft[target] ? '' : ' (default)'}
              </small>
            </div>
            <div className="inline">
              {draft[target] ? (
                <button
                  type="button"
                  title={'Reset ' + labels[target].toLowerCase() + ' to default'}
                  onClick={() => setDraft({ ...draft, [target]: null })}
                >
                  <RotateCcw />
                  Reset
                </button>
              ) : null}
              <button
                type="button"
                aria-label={'Choose ' + labels[target].toLowerCase()}
                onClick={() => choose(target)}
                className="secondary"
              >
                Choose…
              </button>
            </div>
          </div>
        ))}
      </div>
      <footer>
        <small>Only for this project</small>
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

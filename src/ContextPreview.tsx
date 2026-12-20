import { copyPreview } from './clipboard'
import { Copy } from 'lucide-react'
import { title } from './model'
import { sessions } from './sessions'

import { useRef, useState } from 'react'
export default function ContextPreview({
  id,
  onClose,
  onCopied,
}: {
  id: string
  onClose: () => void
  onCopied: () => void
}) {
  const preview = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(() => {
    const s = sessions.get(id)!
    const c = s.command
    return [
      'Project: ' + title(s.project),
      'Project folder: ' + s.project.path,
      'Command: ' + c.name,
      c.description,
      'Working directory: ' + (c.directory || s.project.path),
      'Script: ' + c.script,
      c.serviceUrl && 'Service: ' + c.serviceUrl,
      'Status: ' +
        [s.phase, s.readiness, s.exitCode === null && s.reason].filter(Boolean).join(' · '),
      s.exitCode !== null && 'Exit code: ' + s.exitCode,
      '\nRecent output:\n' + s.logs(),
    ]
      .filter(Boolean)
      .join('\n')
  })
  async function copy() {
    await copyPreview(preview.current)
    onCopied()
  }

  return (
    <form
      role="dialog"
      aria-labelledby="context-title"
      onSubmit={(event) => {
        event.preventDefault()
        copy()
      }}
      className="modal"
    >
      <header>
        <div className="stamp">
          <Copy />
        </div>
        <h2 id="context-title">Copy Context for AI</h2>
      </header>
      <div className="formbody">
        <label>
          Review and remove sensitive details before copying.{' '}
          <textarea
            ref={preview}
            value={text ?? ''}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            rows={17}
          />
        </label>
        <small>Includes up to 100 recent lines. Nothing is sent to an AI service.</small>
      </div>
      <footer>
        <span className="spacer" />
        <button type="button" onClick={() => onClose()} className="secondary">
          Cancel
        </button>
        <button disabled={!text.trim()} className="primary">
          <Copy />
          Copy
        </button>
      </footer>
    </form>
  )
}

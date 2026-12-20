import './FileEditor.css'
import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { Save } from 'lucide-react'
import type { openEditor } from './monaco'

import { useRef, useState, useEffect, useImperativeHandle } from 'react'
import type { ProjectView } from './workspace'
export default function FileEditor({
  projectId,
  path,
  disk,
  readError,
  onSaved,
  onRefresh,
  onClose,
  ref,
}: {
  projectId: string
  path: string
  disk?: string
  readError: string
  onSaved: (text: string) => void
  onRefresh: () => void
  onClose: () => void
  ref?: React.Ref<NonNullable<ProjectView['fileEditor']>>
}) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<ReturnType<typeof openEditor> | null>(null)
  const original = useRef(disk ?? '')
  const [version, setVersion] = useState(0)
  const [savedVersion, setSavedVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const dirty = version !== savedVersion
  const conflict = !saving && (!!readError || disk !== original.current)
  const shortcut = navigator.userAgent.includes('Windows') ? 'Ctrl+S' : '⌘S'
  useEffect(() => {
    let disposed = false
    void import('./monaco')
      .then(({ openEditor }) => {
        if (disposed || !host.current) return
        const instance = openEditor(host.current, path, original.current, setVersion)
        editor.current = instance
        setSavedVersion(instance.version())
        setVersion(instance.version())
      })
      .catch((e) => setError('Could not load the editor. ' + String(e)))
    return () => {
      disposed = true
      editor.current?.dispose()
      editor.current = null
    }
  }, [path])
  async function save() {
    if (!editor.current || !dirty || conflict || busy.current) return
    const text = editor.current.text()
    busy.current = true
    setSaving(true)
    setError('')
    try {
      await invoke('save_text', { id: projectId, path, original: original.current, text })
      original.current = text
      setSavedVersion(version)
      onSaved(text)
    } catch (e) {
      setError(String(e))
      onRefresh()
    } finally {
      busy.current = false
      setSaving(false)
      editor.current?.focus()
    }
  }
  async function canLeave() {
    if (busy.current) return false
    if (!dirty) return true
    busy.current = true
    try {
      return await confirm('Discard unsaved changes to ' + path + '?', {
        title: 'Unsaved changes',
        kind: 'warning',
        okLabel: 'Discard',
        cancelLabel: 'Keep Editing',
      })
    } finally {
      busy.current = false
    }
  }
  async function close() {
    if (await canLeave()) onClose()
  }

  useImperativeHandle(ref, () => ({ canLeave, save }))

  return (
    <>
      <div className="file-heading">
        <span title={path} className="ellipsis">
          {path}
        </span>
        {dirty ? <small className="modified">Unsaved</small> : null}
        <span className="spacer" />
        <button disabled={saving} onClick={close}>
          {dirty ? 'Cancel' : 'Done'}
        </button>
        <button
          disabled={!dirty || saving || conflict}
          title={'Save (' + shortcut + ')'}
          onClick={save}
          className="primary"
        >
          <Save />
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {conflict || error ? (
        <div role="alert" className="warning">
          {conflict
            ? (readError || 'File changed on disk.') +
              (dirty
                ? ' Copy your edits before closing to avoid losing them.'
                : ' Close the editor to reload the file.')
            : error}
        </div>
      ) : null}
      {!version && !error ? <div className="empty">Loading editor…</div> : null}
      <div ref={host} className="editor-host" />
    </>
  )
}

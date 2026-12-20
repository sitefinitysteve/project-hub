import { observer } from 'mobx-react-lite'
import { ChevronRight, CopyMinus, RefreshCw, GitBranch, Files } from 'lucide-react'
import FileEditor from './FileEditor'
import ExplorerTree from './ExplorerTree'
import ExplorerPreview from './ExplorerPreview'
import { title, type Project } from './model'
import { useExplorer } from './useExplorer'
import { useFilesWidth } from './useFilesWidth'
import { useImperativeHandle, useRef, useState } from 'react'
import type { ProjectView } from './workspace'
export default observer(function ExplorerPane({
  project,
  onSaved,
  ref,
}: {
  project: Project
  onSaved: () => void
  ref?: React.Ref<ProjectView>
}) {
  const explorer = useExplorer(project)
  const { state, preview, saved, collapseAll, refresh } = explorer
  const { marks, branch, gitError, selected, text, readError } = state
  const [editing, setEditing] = useState(false)
  const fileEditor = useRef<NonNullable<ProjectView['fileEditor']>>(null)
  useImperativeHandle(
    ref,
    () => ({
      refresh,
      get fileEditor() {
        return fileEditor.current
      },
    }),
    [refresh],
  )
  const { filesWidth, resizeFiles, resetFilesWidth } = useFilesWidth('explorerFilesWidth')
  async function choose(path: string) {
    if (path === selected) return
    if (fileEditor.current && !(await fileEditor.current.canLeave())) return
    setEditing(false)
    void preview(path)
  }
  function didSave(source: string) {
    saved(source)
    onSaved()
  }

  return (
    <>
      <header data-tauri-drag-region="" className="heading">
        <span title={project.path} className="muted ellipsis">
          {title(project)}
        </span>
        <ChevronRight />
        <b>Explorer</b>
        <span data-tauri-drag-region="" className="spacer" />
        {branch ? (
          <span title={branch} className="branch muted ellipsis">
            <GitBranch /> {branch}
          </span>
        ) : null}
        {gitError ? (
          <span title={gitError} className="muted ellipsis">
            Git status unavailable
          </span>
        ) : null}
        <button
          title="Collapse all folders"
          aria-label="Collapse all folders"
          onClick={collapseAll}
        >
          <CopyMinus />
        </button>
        <button title="Refresh Explorer" aria-label="Refresh Explorer" onClick={refresh}>
          <RefreshCw />
        </button>
      </header>
      <div className="review">
        <ExplorerTree
          project={project}
          explorer={explorer}
          selected={selected}
          onSelect={choose}
          width={filesWidth}
          autoFocus
        />
        <div
          title="Drag to resize · Double-click to reset"
          onPointerDown={resizeFiles}
          onDoubleClick={resetFilesWidth}
          className="divider"
        />
        {selected ? (
          <div className="review-body">
            {editing ? (
              <FileEditor
                ref={fileEditor}
                projectId={project.id}
                path={selected}
                disk={text}
                readError={readError}
                onSaved={didSave}
                onRefresh={refresh}
                onClose={() => setEditing(false)}
              />
            ) : (
              <ExplorerPreview
                project={project}
                selected={selected}
                text={text}
                readError={readError}
                onEdit={() => setEditing(true)}
              />
            )}
          </div>
        ) : (
          <div className="empty">
            <Files />
            Select a file to preview it
          </div>
        )}
      </div>
      <footer>
        <span className="ellipsis">{project.path}</span>
        <span className="spacer" />
        {selected && marks.has(selected) ? (
          <span className="ellipsis">{marks.get(selected)?.details.join(' · ')}</span>
        ) : null}
      </footer>
    </>
  )
})

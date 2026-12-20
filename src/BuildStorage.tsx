import clsx from 'clsx'
import { useLayoutEffect, useRef, useState } from 'react'
import './BuildStorage.css'
import { invoke } from '@tauri-apps/api/core'
import {
  HardDrive,
  FolderOpen,
  Trash2,
  TriangleAlert,
  RefreshCw,
  LockKeyhole,
  Package,
  Layers,
  CircleHelp,
} from 'lucide-react'
import {
  cleanupPlan,
  displayBytes,
  outputGroups,
  sidebarSizeLabel,
  type Usage,
  type LocalFolder,
} from './builds'
import { basename, title, type Project } from './model'

const kinds = {
  node: { label: 'Node.js dependencies', icon: Package },
  composer: { label: 'PHP · Composer dependencies', icon: Package },
  python: { label: 'Python virtual environment', icon: Layers },
  next: { label: 'Next.js build', icon: Layers },
  artifacts: { label: 'Compiled artifacts', icon: Package },
  intermediate: { label: 'Intermediate build files', icon: Layers },
  combined: { label: 'Artifacts and intermediate files', icon: Package },
  unverified: { label: 'Unverified output folder', icon: CircleHelp },
}

type Cleanup = {
  paths: string[]
  folder?: LocalFolder
  size: string
}

export default function BuildStorage({
  project,
  usage,
  active,
  windows,
  refreshing,
  cleaning,
  onCleaningChange,
  onRefresh,
  onClose,
}: {
  project: Project
  usage: Usage
  active: boolean
  windows: boolean
  refreshing: boolean
  cleaning: boolean
  onCleaningChange: (busy: boolean) => void
  onRefresh: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const groups = outputGroups(usage)
  const { paths, size } = cleanupPlan(usage)
  const [message, setMessage] = useState('')
  const [selection, setSelection] = useState<Cleanup>()
  const cancelButton = useRef<HTMLButtonElement>(null)
  const canClear = (folder: LocalFolder) =>
    (folder.kind === 'node' || folder.kind === 'composer') &&
    !!folder.revision &&
    !folder.blocked &&
    folder.bytes > 0 &&
    !usage.partial
  const hasPackages = usage.folders.some(canClear)
  const busy = active || cleaning || refreshing
  const folder = selection?.folder
  const duplicateName =
    folder && usage.folders.some((item) => item.kind === folder.kind && item.path !== folder.path)
  const changed =
    !!selection &&
    (folder
      ? !usage.folders.some(
          (item) =>
            item.path === folder.path &&
            item.kind === folder.kind &&
            item.revision === folder.revision &&
            item.missingLockfile === folder.missingLockfile &&
            item.hasLinks === folder.hasLinks &&
            item.bytes === folder.bytes &&
            canClear(item),
        )
      : paths.length !== selection.paths.length ||
        paths.some((path) => !selection.paths.includes(path)) ||
        size !== selection.size)
  useLayoutEffect(() => {
    if (selection) cancelButton.current?.focus()
  }, [selection])

  function requestCleanup(folder?: LocalFolder) {
    if (busy || (folder ? !canClear(folder) : !paths.length)) return
    setMessage('')
    setSelection(
      folder ? { folder, paths: [folder.path], size: displayBytes(folder.bytes) } : { paths, size },
    )
  }

  async function clean() {
    if (!selection || busy || changed) return
    onCleaningChange(true)
    try {
      if (folder) {
        await invoke('clean_dependencies', {
          id: project.id,
          target: folder.path,
          revision: folder.revision,
          bytes: folder.bytes,
        })
        setMessage(
          'Cleared ' +
            basename(folder.path) +
            '. Reinstall dependencies before running the project.',
        )
      } else {
        await invoke('clean_build', { id: project.id, targets: selection.paths })
        setMessage('Removed this project’s Rust build files.')
      }
    } catch (e) {
      setMessage(String(e))
    } finally {
      setSelection(undefined)
      onCleaningChange(false)
      onRefresh()
    }
  }

  function reveal(path: string, disabled = false) {
    return (
      <button
        disabled={disabled || cleaning}
        onClick={() => invoke('show_folder', { path }).catch((e) => setMessage(String(e)))}
        className="reveal"
      >
        <FolderOpen />
        Show in {windows ? 'Explorer' : 'Finder'}
      </button>
    )
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="build-title"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && selection) {
          event.stopPropagation()
          event.preventDefault()
          if (!cleaning) setSelection(undefined)
        }
      }}
      className="modal storage"
    >
      <header>
        <div className="stamp">
          <HardDrive />
        </div>
        <h2 id="build-title">Project Storage</h2>
        <span aria-hidden="true" className="slash">
          /
        </span>
        <span title={title(project)} className="project-name ellipsis">
          {title(project)}
        </span>
        <span className="spacer" />
        <small
          title={usage.live ? 'Updates after file changes' : 'Refresh to check disk usage'}
          className={clsx('status', { live: usage.live })}
        >
          {refreshing ? 'Refreshing…' : usage.live ? 'Live' : 'Manual'}
        </small>
        <button
          aria-label="Refresh"
          title="Refresh project size and folders"
          disabled={cleaning || refreshing || !!selection}
          onClick={onRefresh}
          className="refresh"
        >
          <RefreshCw />
        </button>
      </header>
      <div className="body">
        <section>
          <div className="folder-title">
            <strong>Project size</strong>
            <span className="spacer" />
            <b className="size">{sidebarSizeLabel(usage)}</b>
          </div>
          <div className="mono path">{project.path}</div>
          <div className="actions">
            {reveal(project.path)}
            {usage.partial && <small>Some files couldn’t be measured.</small>}
          </div>
        </section>
        {groups.map((group) => (
          <section key={group.name}>
            <h3>{group.name}</h3>
            <div className="folders">
              {group.outputs.map((output, index) => {
                const { label, icon: Icon } = kinds[output.kind]
                const dependency = !('inProject' in output) && canClear(output) ? output : undefined
                const pathId = dependency ? `dependency-path-${index}` : undefined
                return (
                  <article key={output.path}>
                    <div className="folder-title">
                      <Icon
                        className={clsx({ mint: !!dependency || paths.includes(output.path) })}
                      />
                      <strong>{label}</strong>
                      <span className="spacer" />
                      <b className="size">{displayBytes(output.bytes)}</b>
                    </div>
                    <div id={pathId} className="mono path">
                      {output.path}
                    </div>
                    <div className="actions">
                      {reveal(output.path, !output.bytes)}
                      <span className="spacer" />
                      {dependency ? (
                        <button
                          className="danger"
                          aria-describedby={pathId}
                          disabled={busy || !!selection}
                          onClick={() => requestCleanup(dependency)}
                        >
                          <Trash2 /> Clear
                        </button>
                      ) : output.blocked ? (
                        <small className="locked">
                          <LockKeyhole />
                          {output.blocked}
                        </small>
                      ) : (
                        <small>
                          {!output.bytes
                            ? 'Empty'
                            : paths.includes(output.path)
                              ? 'Included in cleanup'
                              : 'Read-only'}
                        </small>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        ))}
        {!selection && (hasPackages || paths.length > 0) && (
          <small>Cleanup only affects the folders you confirm. Shared caches stay intact.</small>
        )}
      </div>
      {message && (
        <small className="notice" role="status">
          {message}
        </small>
      )}
      {active && (paths.length > 0 || hasPackages) && (
        <small className="notice">Stop this project’s commands before cleanup.</small>
      )}
      {selection ? (
        <section className="cleanup-confirm" aria-label="Confirm cleanup">
          <strong>
            <TriangleAlert aria-hidden="true" />
            {folder
              ? `Are you sure you want to delete ${basename(folder.path)}?`
              : 'Are you sure you want to delete these Rust builds?'}
            <span className="spacer" />
            <span>{selection.size}</span>
          </strong>
          <div id="cleanup-paths" className="mono path">
            {selection.paths.join('\n')}
          </div>
          <div id="cleanup-consequences">
            {duplicateName && (
              <p className="caution">
                This project has multiple {basename(folder.path)} folders. Check the path above.
              </p>
            )}
            {folder?.missingLockfile && (
              <p className="caution">
                No {folder.kind === 'composer' ? 'composer.lock' : 'lockfile'} found beside this
                folder. Reinstalling may give you different package versions.
              </p>
            )}
            {folder?.hasLinks && (
              <p>
                This folder contains symbolic links. Clearing it removes the links and leaves their
                external targets intact.
              </p>
            )}
            <p>
              {folder
                ? 'Any local edits inside this folder will be lost. Stop external installs first. You’ll need to reinstall dependencies.'
                : 'This permanently removes the listed build folders, including binaries and installers. Stop external builds first.'}
            </p>
          </div>
          {changed && !cleaning && (
            <small role="alert">
              The folders changed. Cancel and review the updated paths and warnings.
            </small>
          )}
          <div className="actions">
            <span className="spacer" />
            <button
              aria-describedby="cleanup-paths cleanup-consequences"
              ref={cancelButton}
              disabled={cleaning}
              onClick={() => setSelection(undefined)}
              className="secondary"
            >
              Cancel
            </button>
            <button
              aria-describedby="cleanup-paths cleanup-consequences"
              disabled={busy || changed}
              onClick={clean}
              className="danger"
            >
              <Trash2 />
              {cleaning ? 'Clearing…' : 'Delete Permanently'}
            </button>
          </div>
        </section>
      ) : (
        <footer>
          {paths.length > 0 && (
            <button disabled={busy} onClick={() => requestCleanup()} className="danger">
              <Trash2 />
              Clean Up Rust Builds · {size}…
            </button>
          )}
          <span className="spacer" />
          <button autoFocus onClick={onClose} className="primary">
            Done
          </button>
        </footer>
      )}
    </dialog>
  )
}

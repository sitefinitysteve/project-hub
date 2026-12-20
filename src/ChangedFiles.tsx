import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { Fragment } from 'react'
import './ChangedFiles.css'
import {
  ChevronDown,
  ChevronRight,
  FolderTree,
  List,
  ListTree,
  Minus,
  Plus,
  CopyMinus,
  CircleCheck,
} from 'lucide-react'
import { changeTree, fileRow } from './changeTree'
import { parent } from './explorer'
import { fileIconUrl } from './fileIcons'
import { summarize, type Stats } from './gitStats'
import LineCounts from './LineCounts'
import { basename, type Change } from './model'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { observable } from 'mobx'
export type FileView = 'list' | 'folders' | 'tree'
export default observer(function ChangedFiles({
  view,
  onViewChange,
  projectTree,
  collapseAll,
  files,
  reviewed,
  filtered,
  selected,
  stats,
  busy,
  onToggle,
  onChoose,
  onStageAll,
  children,
}: {
  view: FileView
  onViewChange: (view: FileView) => void
  projectTree: React.ReactNode
  collapseAll: () => void
  files: Change[]
  reviewed: ReadonlySet<string>
  filtered: boolean
  selected?: string
  busy: boolean
  stats?: Stats
  onChoose: (file: Change) => void
  onToggle: (file: Change) => void
  children: React.ReactNode
  onStageAll: (unstage: boolean) => void
}) {
  const pane = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(true)
  const tree = view === 'folders'
  const [hidden] = useState(() => observable.set<boolean>())
  const [stagedFolders] = useState(() => observable.set<string>())
  const [workingFolders] = useState(() => observable.set<string>())
  const [folderTick, setFolderTick] = useState(0)
  const conflicts = useMemo(() => files.some((f) => f.status === '!'), [files])
  const folders = (staged: boolean) => (staged ? stagedFolders : workingFolders)
  const sections = useMemo(() => {
    if (view === 'tree') return []
    return [true, false].map((staged) => {
      const items = files.filter((f) => f.staged === staged)
      return {
        staged,
        name: staged ? 'Staged' : 'Changes',
        count: items.length,
        items,
        rows: tree ? changeTree(items, folders(staged)) : items.map((f) => fileRow(f)),
        totals: summarize(items, stats),
      }
    })
  }, [files, stats, view, tree, folderTick, stagedFolders, workingFolders])
  function toggle<T>(set: Set<T>, key: T, isFolder = false) {
    if (set.has(key)) set.delete(key)
    else set.add(key)
    if (isFolder) setFolderTick((t) => t + 1)
  }

  useLayoutEffect(() => {
    if (!selected || view === 'tree') return
    const staged = selected.startsWith('+')
    hidden.delete(staged)
    let opened = false
    for (let dir = parent(selected.slice(1)); dir; dir = parent(dir)) {
      if (folders(staged).delete(dir)) opened = true
    }
    if (opened) setFolderTick((t) => t + 1)
    const frame = requestAnimationFrame(() =>
      pane.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [selected, view, expanded])
  function navigate(event: React.KeyboardEvent) {
    if (!tree || !event.key.startsWith('Arrow') || event.altKey || event.ctrlKey || event.metaKey)
      return
    const button = event.target as HTMLButtonElement
    if (!button.hasAttribute('data-depth')) return
    const buttons = Array.from(pane.current!.querySelectorAll<HTMLButtonElement>('[data-depth]'))
    const index = buttons.indexOf(button)
    const depth = Number(button.dataset.depth)
    const expanded = button.getAttribute('aria-expanded')
    let target = index
    switch (event.key) {
      case 'ArrowUp':
        target--
        break
      case 'ArrowDown':
        target++
        break
      case 'ArrowLeft':
        if (expanded === 'true') button.click()
        else if (depth >= 0) {
          target--
          while (target > 0 && Number(buttons[target].dataset.depth) >= depth) target--
        }
        break
      case 'ArrowRight':
        if (expanded === 'false') button.click()
        else if (Number(buttons[index + 1]?.dataset.depth) > depth) target++
        break
      default:
        return
    }
    event.preventDefault()
    buttons[target]?.focus()
  }
  return (
    <aside className="source-control" aria-label="Source control">
      <div className="changes-toolbar">
        <button
          aria-expanded={expanded}
          className="changes-label"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />} Changes
        </button>
        <span className="spacer" />
        <div role="group" aria-label="File view" className="file-views">
          {view === 'tree' && (
            <button
              title="Collapse all folders"
              aria-label="Collapse all folders"
              onClick={collapseAll}
            >
              <CopyMinus />
            </button>
          )}
          {(
            [
              ['list', 'List', List],
              ['folders', 'Changes by folder', ListTree],
              ['tree', 'Explorer', FolderTree],
            ] as const
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              aria-label={label}
              title={label}
              aria-pressed={view === mode}
              onClick={() => onViewChange(mode)}
              className={clsx({ selected: view === mode })}
            >
              <Icon />
            </button>
          ))}
        </div>
      </div>
      {expanded && (
        <>
          {children}
          {view === 'tree' ? (
            projectTree
          ) : (
            <div
              ref={pane}
              aria-label="Changed files"
              onKeyDown={navigate}
              className="changed-files"
            >
              {filtered && !files.length && (
                <div className="no-results muted">No matching changes</div>
              )}
              {sections
                .filter((g) => g.count)
                .map((group) => (
                  <section key={group.name}>
                    <div className="group-heading">
                      <button
                        data-depth="-1"
                        aria-expanded={!hidden.has(group.staged)}
                        onClick={() => toggle(hidden, group.staged)}
                        className="group"
                      >
                        {hidden.has(group.staged) ? <ChevronRight /> : <ChevronDown />}
                        {group.name} <span className="group-size">{group.count}</span>
                        <span className="spacer" />
                        {group.count && files.length !== group.count ? (
                          <LineCounts lines={group.totals} />
                        ) : null}
                      </button>
                      {!filtered && group.count > 0 && (
                        <button
                          className="stage-group"
                          disabled={busy || conflicts}
                          onClick={() => onStageAll(group.staged)}
                          title={
                            group.staged
                              ? 'Unstage all files'
                              : 'Stage all files, including untracked files'
                          }
                        >
                          {group.staged ? 'Unstage All' : 'Stage All'}
                        </button>
                      )}
                    </div>
                    {!hidden.has(group.staged) ? (
                      <>
                        {group.rows.map((row) => (
                          <Fragment key={row.key}>
                            {row.folder ? (
                              <button
                                style={{ '--depth': row.depth } as React.CSSProperties}
                                title={row.path}
                                aria-expanded={row.expanded}
                                data-depth={row.depth}
                                onClick={() => toggle(folders(group.staged), row.path, true)}
                                className="folder"
                              >
                                {row.expanded ? <ChevronDown /> : <ChevronRight />}
                                <span className="ellipsis">{row.name}</span>
                                <span className="spacer" />
                                <small>{row.count}</small>
                                <span className={clsx('mark', 'status-' + row.status)} />
                              </button>
                            ) : (
                              <div className={clsx('file row', { chosen: selected === row.key })}>
                                <button
                                  style={{ '--depth': row.depth } as React.CSSProperties}
                                  data-depth={row.depth}
                                  onClick={() => onChoose(row.file)}
                                  title={
                                    (row.file.original ? row.file.original + ' → ' : '') +
                                    row.file.path
                                  }
                                >
                                  {reviewed.has(row.key) ? (
                                    <CircleCheck aria-label="Reviewed" className="reviewed-icon" />
                                  ) : (
                                    <img
                                      src={fileIconUrl(row.file.path)}
                                      alt=""
                                      draggable="false"
                                      className="file-icon"
                                    />
                                  )}
                                  <span className="filename">
                                    <span className="ellipsis">{basename(row.file.path)}</span>
                                    {!tree ? (
                                      <small className="ellipsis">
                                        {row.file.path.slice(0, row.file.path.lastIndexOf('/') + 1)}
                                      </small>
                                    ) : null}
                                  </span>
                                  {row.file.status !== '!' ? (
                                    <LineCounts lines={stats?.[row.key]} />
                                  ) : null}
                                </button>
                                <button
                                  disabled={busy || row.file.status === '!'}
                                  onClick={() => onToggle(row.file)}
                                  title={
                                    row.file.status === '!'
                                      ? 'Resolve conflict in your editor'
                                      : row.file.staged
                                        ? 'Unstage file'
                                        : 'Stage file'
                                  }
                                  className={clsx('file-action', 'status-' + row.file.status)}
                                >
                                  <b>{row.file.status}</b>
                                  {row.file.status !== '!' ? (
                                    row.file.staged ? (
                                      <Minus />
                                    ) : (
                                      <Plus />
                                    )
                                  ) : null}
                                </button>
                              </div>
                            )}
                          </Fragment>
                        ))}
                      </>
                    ) : null}
                  </section>
                ))}
            </div>
          )}
        </>
      )}
    </aside>
  )
})

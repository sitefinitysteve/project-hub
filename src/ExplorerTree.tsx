import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, ChevronDown } from 'lucide-react'
import { fileIconUrl } from './fileIcons'
import { title, type Project } from './model'
import { parent } from './explorer'
import type { useExplorer } from './useExplorer'
import './Explorer.css'

export default observer(function ExplorerTree({
  project,
  explorer,
  selected,
  onSelect,
  width,
  embedded = false,
  autoFocus = false,
}: {
  project: Project
  explorer: ReturnType<typeof useExplorer>
  selected: string
  onSelect: (path: string) => void
  width?: number
  embedded?: boolean
  autoFocus?: boolean
}) {
  const {
    toggle,
    state: { marks, ignored: ignoredPaths },
  } = explorer
  const rows = explorer.rows.get()
  const tree = useRef<HTMLElement>(null)
  const [cursor, setCursor] = useState('')
  const active = rows.find((row) => row.path === cursor) ?? rows[0]
  useEffect(() => {
    if (autoFocus) tree.current?.querySelector('button')?.focus()
  }, [autoFocus])
  const { ignored, items } = useMemo(() => {
    const ignored = new Set(ignoredPaths)
    const items = rows.map((row) => {
      const mark = marks.get(row.path)
      if (ignored.has(parent(row.path))) ignored.add(row.path)
      return {
        ...row,
        mark,
        icon: row.folder ? undefined : fileIconUrl(row.name),
        tooltip: [row.path || project.path, ...(mark?.details ?? [])].join('\n'),
      }
    })
    return { ignored, items }
  }, [rows, marks, ignoredPaths, project.path])
  function navigate(event: React.KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const row = rows[index]
    let target = index
    switch (event.key) {
      case 'ArrowDown':
        target++
        break
      case 'ArrowUp':
        target--
        break
      case 'Home':
        target = 0
        break
      case 'End':
        target = rows.length - 1
        break
      case 'ArrowLeft':
        if (row.expanded) toggle(row.path)
        else target = rows.findIndex((item) => item.path === parent(row.path))
        break
      case 'ArrowRight':
        if (row.folder && !row.expanded) toggle(row.path)
        else if (rows[index + 1]?.depth > row.depth) target++
        break
      default:
        return
    }
    event.preventDefault()
    tree.current?.querySelectorAll('button')[target]?.focus()
  }
  return (
    <aside
      ref={tree}
      role="tree"
      aria-label={title(project)}
      style={{ width }}
      className={clsx('tree', embedded ? 'project-tree' : 'files')}
    >
      {items.map((row, index) => (
        <Fragment key={row.path}>
          <button
            role="treeitem"
            style={{ paddingLeft: 6 + row.depth * 15 + 'px' }}
            data-status={row.mark?.status}
            aria-level={row.depth + 1}
            aria-selected={row.path === selected && !row.folder}
            aria-expanded={row.expanded}
            aria-label={[row.name, ...(row.mark?.details ?? [])].join(', ')}
            title={row.tooltip}
            tabIndex={active.path === row.path ? 0 : -1}
            onFocus={() => setCursor(row.path)}
            onClick={() => (row.folder ? toggle(row.path) : onSelect(row.path))}
            onKeyDown={(event) => navigate(event, index)}
            className={clsx('entry', {
              root: !row.depth,
              folder: row.folder,
              ignored: !row.mark && ignored.has(row.path),
            })}
          >
            {row.folder ? (
              row.expanded ? (
                <ChevronDown />
              ) : (
                <ChevronRight />
              )
            ) : (
              <img src={row.icon} alt="" draggable="false" className="file-icon" />
            )}
            <span className="ellipsis">{row.name}</span>
            <span className="spacer" />
            {row.mark ? (
              <span aria-hidden="true" className="badge">
                {row.folder ? '' : row.mark.status}
              </span>
            ) : null}
          </button>
          {row.message ? (
            <div style={{ paddingLeft: 28 + row.depth * 15 + 'px' }} className="message muted">
              {row.message}
            </div>
          ) : null}
        </Fragment>
      ))}
    </aside>
  )
})

import clsx from 'clsx'
import './SidebarChanges.css'
import { GitBranch } from 'lucide-react'
import LineCounts from './LineCounts'
import type { ChangeSummary } from './gitStats'

export default function SidebarChanges({
  summary,
  narrow,
  className,
  onClick,
}: {
  summary?: ChangeSummary
  narrow: boolean
  className: string
  onClick: () => void
}) {
  const files = summary?.files ?? 0
  const description = `${files} changed ${files === 1 ? 'file' : 'files'}`
  const lines = summary?.lines
  return (
    <button onClick={onClick} className={clsx(className, 'row sub git', { narrow })}>
      <GitBranch />
      <span className="git-label">
        <span className="ellipsis">Changes</span>
        {files > 0 && (
          <span className="git-file-count" title={description} aria-label={description}>
            {files.toLocaleString()}
          </span>
        )}
      </span>
      {lines && (lines.added || lines.removed) ? (
        <LineCounts lines={lines} compactAt={narrow ? 1000 : 100000} />
      ) : null}
    </button>
  )
}

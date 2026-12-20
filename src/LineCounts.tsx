import './LineCounts.css'
import type { Lines } from './gitStats'

export default function LineCounts(props: { lines?: Lines | null; compactAt?: number }) {
  const { lines } = props
  function format(count: number) {
    return props.compactAt && count >= props.compactAt
      ? count.toLocaleString('en', { notation: 'compact', maximumSignificantDigits: 2 })
      : count.toLocaleString()
  }
  const description = (() => {
    const counts = props.lines
    if (!counts) return 'Binary file'
    return [
      `${counts.added} ${counts.added === 1 ? 'addition' : 'additions'}`,
      `${counts.removed} ${counts.removed === 1 ? 'deletion' : 'deletions'}`,
      counts.partial ? 'Partial total. Some files have no line count.' : '',
    ]
      .filter(Boolean)
      .join(', ')
  })()
  return (
    <>
      {lines !== undefined ? (
        <span title={description} aria-label={description} className="counts">
          {lines ? (
            <>
              <span className="added">+{format(lines.added)}</span>
              <span className="removed">−{format(lines.removed)}</span>
              {lines.partial ? <span className="muted">*</span> : null}
            </>
          ) : (
            <span>Binary</span>
          )}
        </span>
      ) : null}
    </>
  )
}

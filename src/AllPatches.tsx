import { ReviewToggle } from './ReviewTools'
import type { Stats } from './gitStats'
import LineCounts from './LineCounts'
import { Virtualizer } from '@pierre/diffs/react'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import type { Change } from './model'
import Patch, { type Preview, type PatchActions } from './Patch'

type Props = PatchActions & {
  stats?: Stats
  root: string
  mode: string
  onChoose: (file: Change) => void
  onToggle: (file: Change) => void
}

export default function AllPatches({ files, ...props }: Props & { files: Change[] }) {
  return (
    <Virtualizer className="patch">
      {[true, false].map((staged) =>
        files
          .filter((file) => file.staged === staged)
          .map((file) => <Section key={file.key} {...props} file={file} />),
      )}
    </Virtualizer>
  )
}

function Section({
  root,
  file,
  mode,
  busy,
  onChoose,
  onToggle,
  onHunk,
  book,
  stats,
}: Props & { file: Change }) {
  const section = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  const [result, setResult] = useState<Preview | string>()
  // Pierre virtualizes rows. Fetch only nearby patches and reserve their height
  // when unloading so scrolling back doesn't keep the whole repository in memory.
  useEffect(() => {
    const el = section.current!
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting && el.querySelector('diffs-container, .plain, .image-diff'))
          el.style.height = entry.boundingClientRect.height + 'px'
        setNear(entry.isIntersecting)
      },
      { root: el.closest('.patch'), rootMargin: '600px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!near) {
      setResult(undefined)
      return
    }
    let cancelled = false
    function finish(value: Preview | string) {
      if (cancelled) return
      section.current!.style.height = ''
      setResult(value)
    }
    invoke<Preview>('diff', { root, file, full: false }).then(finish, (error) =>
      finish(String(error)),
    )
    return () => {
      cancelled = true
    }
  }, [near, root, file])
  return (
    <section ref={section} className="review-section">
      <div className="file-heading">
        <span className="muted">{file.staged ? 'Staged' : 'Working tree'}</span>
        <button className="ellipsis" title={file.path} onClick={() => onChoose(file)}>
          {file.path}
        </button>
        <span className="spacer" />
        <LineCounts lines={stats?.[file.key]} compactAt={1000} />
        {book && (
          <ReviewToggle
            book={book}
            file={file}
            disabled={!result || typeof result === 'string' || result.truncated}
            toggle={() => {
              if (result && typeof result !== 'string') book.toggle(file, result.text, stats)
            }}
          />
        )}
        <button
          className="secondary"
          disabled={busy || file.status === '!'}
          onClick={() => onToggle(file)}
        >
          {file.staged ? 'Unstage' : 'Stage'}
        </button>
      </div>
      {result === undefined ? (
        <div className="loading-diff">Loading diff…</div>
      ) : typeof result === 'string' ? (
        <pre className="plain">{result}</pre>
      ) : (
        <Patch
          embedded
          book={book}
          patch={result}
          mode={mode}
          file={file}
          busy={busy}
          onHunk={onHunk}
        />
      )}
    </section>
  )
}

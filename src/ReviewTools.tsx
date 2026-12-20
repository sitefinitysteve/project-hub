import { useEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  Copy,
  MessageSquareText,
  Trash2,
  X,
} from 'lucide-react'
import { basename, type Change } from './model'
import type { Stats } from './gitStats'
import { location, type ReviewBook, type ReviewNote } from './reviewBook'
import { copyPreview } from './clipboard'
import LineCounts from './LineCounts'
import './ReviewTools.css'

type Navigation = {
  files: Change[]
  current?: Change
  stats?: Stats
  book: ReviewBook
  choose: (file: Change) => void
}

export const ReviewToggle = observer(function ReviewToggle({
  book,
  file,
  disabled,
  toggle,
}: {
  book: ReviewBook
  file: Change
  disabled: boolean
  toggle: () => void
}) {
  const checked = book.reviewed.has(file.key)
  const label = checked ? 'Mark as unreviewed' : 'Mark as reviewed'
  return (
    <button
      className="review-toggle"
      aria-pressed={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={toggle}
    >
      {checked ? <CircleCheck /> : <Circle />}
      <span>Reviewed</span>
    </button>
  )
})

export function reviewShortcut(e: KeyboardEvent) {
  return (
    !e.defaultPrevented &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    !e.isComposing &&
    !(
      e.target instanceof HTMLElement &&
      (e.target.closest('textarea,input,select,[contenteditable]') || e.target.isContentEditable)
    ) &&
    !document.querySelector('dialog[open],[role="dialog"],[role="menu"],.modal,.menu')
  )
}

export const ReviewTools = observer(function ReviewTools({
  files,
  current,
  stats,
  book,
  choose,
  mark,
}: Navigation & { mark?: () => void }) {
  const index = files.findIndex((f) => f.key === current?.key)
  const reviewed = files.filter((file) => book.reviewed.has(file.key)).length
  function step(direction: number, skip = false) {
    for (let n = 1; n <= files.length; n++) {
      const start = index === -1 && direction < 0 ? 0 : index
      const file = files[(start + n * direction + files.length) % files.length]
      if (!skip || !book.reviewed.has(file.key)) {
        choose(file)
        return
      }
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!reviewShortcut(e)) return
      if (e.key === 'j' || e.key === 'k') step(e.key === 'j' ? 1 : -1)
      else if (e.key === 'v' && mark && current && !e.repeat) {
        if (!book.reviewed.has(current.key)) mark()
        step(1, true)
      } else return
      e.preventDefault()
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  })
  return (
    <div className="review-tools">
      <button
        title="Previous diff (K)"
        aria-label="Previous diff"
        disabled={!files.length}
        onClick={() => step(-1)}
      >
        <ChevronLeft />
      </button>
      <button
        title="Next diff (J)"
        aria-label="Next diff"
        disabled={!files.length}
        onClick={() => step(1)}
      >
        <ChevronRight />
      </button>
      <ChangeMap files={files} current={current} stats={stats} book={book} choose={choose} />
      <button
        className="review-progress"
        disabled={reviewed === files.length}
        title="Next unreviewed diff · V marks the current diff reviewed and advances"
        aria-label={`${reviewed} of ${files.length} reviewed. Next unreviewed diff`}
        onClick={() => step(1, true)}
      >
        <CircleCheck />
        {reviewed}/{files.length}
        <span>reviewed</span>
      </button>
      <button
        className="notes-button"
        aria-label="Review notes"
        title="Review notes · Use + beside a line to add a note"
        onClick={() => (book.dialog.value = 'summary')}
      >
        <MessageSquareText />
        {book.notes.size || null}
      </button>
    </div>
  )
})

const ChangeMap = observer(function ChangeMap({ files, current, stats, book, choose }: Navigation) {
  const [hover, setHover] = useState<number>()
  const file = hover === undefined ? undefined : files[hover]
  return (
    <div className="change-map" onMouseLeave={() => setHover(undefined)}>
      <ChangeBars
        files={files}
        current={current}
        stats={stats}
        book={book}
        choose={choose}
        setHover={setHover}
      />
      {file && hover !== undefined && (
        <div
          className="map-detail"
          style={{
            left: ((hover + 0.5) / files.length) * 100 + '%',
            transform: `translateX(-${((hover + 0.5) / files.length) * 100}%)`,
          }}
        >
          <span className="ellipsis">{file.path}</span>
          <small>{file.staged ? 'Staged' : 'Working tree'}</small>
          <LineCounts lines={stats?.[file.key]} />
        </div>
      )}
    </div>
  )
})

// Hover updates the tooltip without rebuilding every bar.
const ChangeBars = observer(function ChangeBars({
  files,
  current,
  stats,
  book,
  choose,
  setHover,
}: Navigation & { setHover: (index: number | undefined) => void }) {
  const peak = files.reduce((max, file) => {
    const lines = stats?.[file.key]
    return Math.max(max, lines?.added ?? 0, lines?.removed ?? 0)
  }, 1)
  const height = (n: number) => (n ? Math.max(2, Math.sqrt(n / peak) * 12) : 0)
  return (
    <div className="change-bars" aria-label="Changes by file" role="group">
      {files.map((f, i) => {
        const lines = stats?.[f.key]
        const selected = f.key === current?.key
        return (
          <button
            key={f.key}
            aria-label={`Open ${f.staged ? 'staged' : 'working tree'} diff for ${f.path}`}
            tabIndex={selected || (!current && !i) ? 0 : -1}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
              if (!step) return
              event.preventDefault()
              const next = event.currentTarget.parentElement?.children[i + step]
              if (next instanceof HTMLElement) next.focus()
            }}
            aria-current={selected}
            data-reviewed={book.reviewed.has(f.key)}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(undefined)}
            onClick={() => choose(f)}
          >
            {files.length <= 6 && (
              <span className="ellipsis">
                {basename(f.path)} · {f.staged ? 'Staged' : 'Working tree'}
              </span>
            )}
            {lines && (lines.added || lines.removed) ? (
              <>
                <i style={{ height: height(lines.added) }} />
                <i style={{ height: height(lines.removed) }} />
              </>
            ) : (
              <i className="unknown" />
            )}
          </button>
        )
      })}
    </div>
  )
})

export const ReviewNotes = observer(function ReviewNotes({ book }: { book: ReviewBook }) {
  const open = book.dialog.value
  if (!open) return null
  return <NoteDialog key={open === 'summary' ? 'summary' : 'edit'} book={book} open={open} />
})

const NoteDialog = observer(function NoteDialog({
  book,
  open,
}: {
  book: ReviewBook
  open: ReviewNote | 'summary'
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(open === 'summary' ? '' : open.text)
  const [copied, setCopied] = useState('')
  const notes = Array.from(book.notes.values())
  const summary = notes.map((note) => location(note) + '\n' + note.text).join('\n\n')
  function close() {
    book.dialog.value = undefined
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    if (open !== 'summary') field.current?.focus()
    return () => el.close()
  }, [open])
  async function copy() {
    try {
      await copyPreview(field.current)
      setCopied('Copied')
    } catch {
      setCopied('Use the Copy shortcut on the selected text.')
    }
  }
  return (
    <dialog className="review-notes" ref={dialog} aria-label="Review notes" onCancel={close}>
      <header>
        <MessageSquareText />
        <b>{open === 'summary' ? 'Review notes' : open.text ? 'Edit note' : 'Add note'}</b>
        <span className="spacer" />
        <button aria-label="Close notes" onClick={close}>
          <X />
        </button>
      </header>
      {open === 'summary' ? (
        <>
          {notes.length ? (
            <>
              <div className="note-list">
                {notes.map((note, i) => (
                  <button key={i} onClick={() => book.edit(note)}>
                    <small>{location(note)}</small>
                    {note.text}
                  </button>
                ))}
              </div>
              <textarea
                ref={field}
                readOnly
                value={summary}
                className={copied && copied !== 'Copied' ? '' : 'copy-source'}
                aria-label="Review text"
                tabIndex={-1}
              />
            </>
          ) : (
            <p>
              Use the + beside a diff line to leave a note. You can edit notes here or copy them
              together for an agent.
            </p>
          )}
          <footer>
            <small role="status">{copied || 'Notes stay in this app session.'}</small>
            <span className="spacer" />
            <button className="primary" disabled={!notes.length} onClick={copy}>
              {copied === 'Copied' ? <Check /> : <Copy />} Copy review
            </button>
          </footer>
        </>
      ) : (
        <>
          <small>{location(open)}</small>
          <textarea
            ref={field}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Review note"
            rows={4}
            placeholder="What should change here?"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) {
                e.preventDefault()
                book.save({ ...open, text })
              }
            }}
          />
          <footer>
            {open.text && (
              <button
                title="Delete note"
                aria-label="Delete note"
                onClick={() => book.save({ ...open, text: '' })}
              >
                <Trash2 />
              </button>
            )}
            <span className="spacer" />
            <button onClick={close}>Cancel</button>
            <button
              className="primary"
              disabled={!text.trim()}
              onClick={() => book.save({ ...open, text })}
            >
              Save note
            </button>
          </footer>
        </>
      )}
    </dialog>
  )
})

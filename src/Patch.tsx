import { observer } from 'mobx-react-lite'
import { ChevronUp, ChevronDown, MessageSquareText } from 'lucide-react'
import { patchVersion, type ReviewBook, type ReviewNote } from './reviewBook'
import { createPortal } from 'react-dom'
import { reviewShortcut } from './ReviewTools'
import { parsePatchFiles, VirtualizedFileDiff } from '@pierre/diffs'
import {
  FileDiff,
  Virtualizer,
  useVirtualizer,
  type DiffLineAnnotation,
  type FileDiffMetadata,
} from '@pierre/diffs/react'
import { useMemo, useEffect, useRef, useState } from 'react'
import type { Change } from './model'
import ImageDiff, { type Images } from './ImageDiff'
import './Patch.css'

export type Preview = {
  text: string
  truncated: boolean
  compact: boolean
  images?: { Ok: Images } | { Err: string }
}
export type PatchActions = {
  book?: ReviewBook
  busy: boolean
  onHunk: (file: Change, expected: string, index: number) => void
}
type Props = PatchActions & { file: Change; patch: Preview; mode: string }

function parse(text: string, full: boolean) {
  if (!text.startsWith('diff --git ') || !text.includes('\n@@ ') || text.includes('\ndiff --cc '))
    return
  try {
    const files = parsePatchFiles(text, { throwOnError: true, disableLineMatching: full }).flatMap(
      (p) => p.files,
    )
    if (files.length && files.every((file) => file.hunks.length)) return files
  } catch {
    // Preserve Git's output for formats the renderer cannot represent.
  }
}

function hunkControls(diff: FileDiffMetadata): DiffLineAnnotation<number>[] | undefined {
  if (diff.hunks.length < 2 || !['100644', '100755'].includes(diff.mode ?? '') || diff.prevMode)
    return
  return diff.hunks.map((hunk, metadata) =>
    hunk.additionCount
      ? { side: 'additions', lineNumber: hunk.additionStart + hunk.additionCount - 1, metadata }
      : { side: 'deletions', lineNumber: hunk.deletionStart + hunk.deletionCount - 1, metadata },
  )
}

type Annotation = { hunk?: number; note?: ReviewNote }
function lineAnnotations(hunks: DiffLineAnnotation<number>[] | undefined, notes: ReviewNote[]) {
  const items = new Map<string, DiffLineAnnotation<Annotation>>()
  for (const { lineNumber, side, metadata } of hunks ?? [])
    items.set(side + lineNumber, { lineNumber, side, metadata: { hunk: metadata } })
  for (const note of notes) {
    const { lineNumber, side } = note
    const key = side + lineNumber
    items.set(key, { side, lineNumber, metadata: { ...items.get(key)?.metadata, note } })
  }
  return items.size ? [...items.values()] : undefined
}

export default observer(function Patch({
  book,
  file,
  patch,
  mode,
  onHunk,
  busy,
  embedded,
  navigation,
}: Props & { embedded?: boolean; navigation?: HTMLElement | null }) {
  const renderer = useRef<VirtualizedFileDiff<Annotation> | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const full = mode === 'Full File' && !patch.compact
  const files = useMemo(
    () => (patch.truncated ? undefined : parse(patch.text, full)),
    [patch.text, patch.truncated, full],
  )
  const hunks = useMemo(
    () =>
      !full && files?.length === 1 && file.status === 'M' && !patch.text.includes('\ufffd')
        ? hunkControls(files[0])
        : undefined,
    [files, file.status, full, patch.text],
  )
  const version = useMemo(() => patchVersion(patch.text), [patch.text])
  useEffect(() => book?.checkPreview(file.key, version), [book, file.key, version])
  const canNote = book && files?.length === 1
  const notes = canNote
    ? [...book.notes.values()].filter((note) => note.key === file.key && note.version === version)
    : []
  const annotations = lineAnnotations(hunks, notes)
  const content = files?.map((diff, i) => (
    <FileDiff<Annotation>
      key={i}
      fileDiff={diff}
      options={{
        disableFileHeader: files.length === 1,
        theme: 'dark-plus',
        themeType: 'dark',
        preferredHighlighter: 'shiki-js',
        diffStyle: mode === 'Split' ? 'split' : 'unified',
        overflow: full ? 'scroll' : 'wrap',
        hunkSeparators: mode === 'Split' ? 'line-info-basic' : 'metadata',
        diffIndicators: 'classic',
        tokenizeMaxLineLength: 4096,
        maxLineDiffLength: 1000,
        onPostRender: navigation
          ? (_, instance, phase) => {
              renderer.current =
                phase !== 'unmount' && instance instanceof VirtualizedFileDiff ? instance : null
            }
          : undefined,
        enableGutterUtility: !!canNote,
        onGutterUtilityClick: canNote
          ? ({ start, side }) =>
              book.edit({
                key: file.key,
                version,
                lineNumber: start,
                side: side ?? 'additions',
                text: '',
              })
          : undefined,
      }}
      lineAnnotations={annotations}
      renderAnnotation={({ metadata: { hunk, note } }) => (
        <>
          {note && (
            <button className="inline-note" title="Edit note" onClick={() => book?.edit(note)}>
              <MessageSquareText />
              {note.text}
            </button>
          )}
          {hunk !== undefined && (
            <button
              className="hunk-action secondary"
              disabled={busy}
              onClick={() => onHunk(file, patch.text, hunk)}
            >
              {file.staged ? 'Unstage' : 'Stage'} hunk {hunk + 1}
            </button>
          )}
        </>
      )}
    />
  ))
  const diff = (
    <>
      {patch.images && 'Err' in patch.images && (
        <div className="notice">Image preview unavailable. {patch.images.Err}</div>
      )}
      {patch.compact && (
        <div className="notice">This file exceeds 512 KiB. Showing changed sections.</div>
      )}
      {patch.truncated && <div className="notice">Preview limited to 512 KiB.</div>}
      {!content ? (
        <pre className="plain">{patch.text || 'No text differences.'}</pre>
      ) : embedded ? (
        content
      ) : (
        <div ref={container} className="whole">
          <Virtualizer className="patch">
            {content}
            {navigation &&
              files?.length === 1 &&
              createPortal(
                <EditNavigation key={version} renderer={renderer} diff={files[0]} />,
                navigation,
              )}
          </Virtualizer>
          {full && <Overview container={container} text={patch.text} />}
        </div>
      )}
    </>
  )
  if (!patch.images || 'Err' in patch.images) return diff
  return (
    <ImageDiff key={file.status} images={patch.images.Ok} path={file.path} hasSource={!!files}>
      {diff}
    </ImageDiff>
  )
})

function EditNavigation({
  renderer,
  diff,
}: {
  renderer: React.RefObject<VirtualizedFileDiff<Annotation> | null>
  diff: FileDiffMetadata
}) {
  const viewport = useVirtualizer()
  const [index, setIndex] = useState<number>()
  const edits = useMemo(
    () =>
      diff.hunks.flatMap((hunk) =>
        hunk.hunkContent.flatMap((block) => {
          if (block.type !== 'change') return []
          const deleted = block.deletions > 0
          return [
            {
              side: deleted ? ('deletions' as const) : ('additions' as const),
              start: deleted
                ? hunk.deletionStart + block.deletionLineIndex - hunk.deletionLineIndex
                : hunk.additionStart + block.additionLineIndex - hunk.additionLineIndex,
            },
          ]
        }),
      ),
    [diff],
  )
  function move(direction: number) {
    const instance = renderer.current
    if (!instance || !viewport || !edits.length) return
    const next = ((index ?? (direction > 0 ? -1 : 0)) + direction + edits.length) % edits.length
    const { start, side } = edits[next]
    viewport.scrollSpanIntoView({
      align: 'center',
      resolveSpan: () => instance.getLinePosition(start, side),
      onDone: () => {},
    })
    instance.setSelectedLines({ start, end: start, side })
    setIndex(next)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.key === '[' || e.key === ']') && reviewShortcut(e)) {
        e.preventDefault()
        move(e.key === ']' ? 1 : -1)
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  if (!edits.length) return null
  return (
    <>
      <button title="Previous edit ([)" aria-label="Previous edit" onClick={() => move(-1)}>
        <ChevronUp />
      </button>
      <span>
        {index === undefined
          ? edits.length + (edits.length === 1 ? ' edit' : ' edits')
          : index + 1 + ' / ' + edits.length}
      </span>
      <button title="Next edit (])" aria-label="Next edit" onClick={() => move(1)}>
        <ChevronDown />
      </button>
    </>
  )
}

function Overview({
  container,
  text,
}: {
  container: React.RefObject<HTMLDivElement | null>
  text: string
}) {
  const map = useRef<HTMLCanvasElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLElement | null>(null)
  function jump(e: React.PointerEvent<HTMLCanvasElement>) {
    const el = scroller.current
    if (!el) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { top, height } = e.currentTarget.getBoundingClientRect()
    el.scrollTop = ((e.clientY - top) / height) * el.scrollHeight - el.clientHeight / 2
  }

  useEffect(() => {
    const el = container.current?.querySelector<HTMLElement>('.patch')
    const canvas = map.current
    const indicator = thumb.current
    if (!el || !canvas || !indicator) return
    scroller.current = el
    // A full Git patch contains every line in unified order, including unchanged context.
    const lines = text
      .slice(text.indexOf('\n@@ '))
      .split('\n')
      .filter((line) => /^[ +-]/.test(line))
    const first = lines.findIndex((line) => line[0] !== ' ')
    function sync() {
      if (!el || !indicator || !el.scrollHeight) return
      indicator.style.top = (el.scrollTop / el.scrollHeight) * 100 + '%'
      indicator.style.height = (el.clientHeight / el.scrollHeight) * 100 + '%'
    }
    function paint() {
      if (!canvas || !lines.length) return
      const scale = window.devicePixelRatio
      canvas.width = canvas.clientWidth * scale
      canvas.height = canvas.clientHeight * scale
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.scale(scale, scale)
      const dy = canvas.clientHeight / lines.length
      lines.forEach((content, i) => {
        const color = content[0] === '+' ? '#51d596' : content[0] === '-' ? '#ff737f' : ''
        const top = i * dy
        if (color) {
          ctx.fillStyle = color + '36'
          ctx.fillRect(0, top, canvas.clientWidth, Math.max(1, dy))
          ctx.fillStyle = color
          ctx.fillRect(canvas.clientWidth - 5, top, 5, Math.max(2, dy))
        }
        const code = content.slice(1)
        const indent = code.search(/\S/)
        if (indent < 0) return
        ctx.fillStyle = color || '#777f8d'
        ctx.fillRect(
          5 + Math.min(20, indent),
          top + dy * 0.3,
          Math.min(code.trim().length, canvas.clientWidth - 14 - Math.min(20, indent)),
          Math.min(2, Math.max(0.7, dy * 0.45)),
        )
      })
      sync()
    }
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    el.addEventListener('scroll', sync)
    const frame = requestAnimationFrame(() => {
      if (lines.length) el.scrollTop = (Math.max(0, first - 5) * el.scrollHeight) / lines.length
      sync()
    })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      el.removeEventListener('scroll', sync)
    }
  }, [container, text])
  return (
    <div title="Click or drag to jump to a line" className="map">
      <canvas
        ref={map}
        onPointerDown={jump}
        onPointerMove={(e) => {
          if (e.buttons === 1) jump(e)
        }}
      />
      <div ref={thumb} />
    </div>
  )
}

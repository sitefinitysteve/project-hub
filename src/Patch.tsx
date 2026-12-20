import clsx from 'clsx'
import { parse, html } from 'diff2html'
import { ColorSchemeType } from 'diff2html/lib/types'
import 'diff2html/bundles/css/diff2html.min.css'
import './Patch.css'
import DOMPurify from 'dompurify'

import { useMemo, useLayoutEffect, useRef, useState } from 'react'
export type Preview = { text: string; truncated: boolean; compact: boolean }
const row = 21
export default function Patch({ patch, mode }: { patch: Preview; mode: string }) {
  const files = useMemo(() => parse(patch.text), [patch.text])
  const lines = useMemo(() => files.flatMap((f) => f.blocks.flatMap((b) => b.lines)), [files])
  const full = mode === 'Full File' && !patch.compact
  const large = lines.length > 5000
  const plain = !lines.length || files.some((f) => f.isCombined || f.isBinary)
  const rendered = useMemo(
    () =>
      full || large || plain
        ? ''
        : DOMPurify.sanitize(
            html(files, {
              drawFileList: false,
              matching: 'lines',
              maxLineLengthHighlight: 1000,
              matchingMaxComparisons: 2000,
              colorScheme: ColorSchemeType.DARK,
              wrapLines: true,
              outputFormat: mode === 'Split' ? 'side-by-side' : 'line-by-line',
            }),
            { USE_PROFILES: { html: true } },
          ),

    [files, mode, full, large, plain],
  )
  const scroller = useRef<HTMLDivElement>(null)
  const map = useRef<HTMLCanvasElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const [start, setStart] = useState(0)
  const [height, setHeight] = useState(0)
  const total = row * lines.length
  const visible = lines.slice(start, start + Math.ceil(height / row) + 12)
  const widest = useMemo(
    () => lines.reduce((max, line) => Math.max(max, line.content.length), 0),
    [lines],
  )
  function syncScroll(scrollTop: number, viewportHeight: number) {
    if (thumb.current && total > 0) {
      thumb.current.style.top = (scrollTop / total) * 100 + '%'
      thumb.current.style.height = Math.min(100, (viewportHeight / total) * 100) + '%'
    }
    const nextStart = Math.max(0, Math.floor(scrollTop / row) - 5)
    setStart((prev) => (prev === nextStart ? prev : nextStart))
  }
  function jump(e: React.PointerEvent) {
    if (!scroller.current || !map.current) return
    map.current.setPointerCapture(e.pointerId)
    const { top, height: h } = map.current.getBoundingClientRect()
    scroller.current.scrollTop = ((e.clientY - top) / h) * total - height / 2
  }

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    let paintFrame = 0
    function paint() {
      paintFrame = 0
      const el = map.current
      if (!el || !lines.length) return
      const scale = window.devicePixelRatio
      el.width = el.clientWidth * scale
      el.height = el.clientHeight * scale
      const ctx = el.getContext('2d')!
      ctx.scale(scale, scale)
      const dy = el.clientHeight / lines.length
      lines.forEach(({ content, type }, i) => {
        const color = type === 'insert' ? '#51d596' : type === 'delete' ? '#ff737f' : ''
        const top = i * dy
        if (color) {
          ctx.fillStyle = color + '36'
          ctx.fillRect(0, top, el.clientWidth, Math.max(1, dy))
          ctx.fillStyle = color
          ctx.fillRect(el.clientWidth - 5, top, 5, Math.max(2, dy))
        }
        const code = content.slice(1)
        const indent = code.search(/\S/)
        if (indent < 0) return
        ctx.fillStyle = color || '#777f8d'
        ctx.fillRect(
          5 + Math.min(20, indent),
          top + dy * 0.3,
          Math.min(code.trim().length, el.clientWidth - 14 - Math.min(20, indent)),
          Math.min(2, Math.max(0.7, dy * 0.45)),
        )
      })
    }

    const observer = new ResizeObserver(() => {
      setHeight(el.clientHeight)
      syncScroll(el.scrollTop, el.clientHeight)
      if (!paintFrame) paintFrame = requestAnimationFrame(paint)
    })
    observer.observe(el)
    setHeight(el.clientHeight)
    const first = lines.findIndex((l) => l.type !== 'context')
    el.scrollTop = Math.max(0, (first - 5) * row)
    syncScroll(el.scrollTop, el.clientHeight)
    paint()
    return () => {
      observer.disconnect()
      if (paintFrame) cancelAnimationFrame(paintFrame)
    }
  }, [lines, full])

  return (
    <>
      {patch.compact ? (
        <div className="notice"> This file exceeds 512 KiB. Showing changed sections. </div>
      ) : null}
      {patch.truncated ? <div className="notice">Preview limited to 512 KiB.</div> : null}
      {plain ? (
        <pre className="plain">{patch.text || 'No text differences.'}</pre>
      ) : full ? (
        <div className="whole">
          <div
            ref={scroller}
            onScroll={(event) =>
              syncScroll(event.currentTarget.scrollTop, event.currentTarget.clientHeight)
            }
            className="full-scroll"
          >
            <div style={{ height: total + 'px', minWidth: 'calc(120px + ' + widest + 'ch)' }}>
              <div style={{ transform: 'translateY(' + start * row + 'px)' }}>
                {visible.map((l, i) => (
                  <div key={start + i} className={clsx('line', l.type)}>
                    <span>{l.oldNumber}</span>
                    <span>{l.newNumber}</span>
                    <code>
                      {l.content[0]} {l.content.slice(1)}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          </div>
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
        </div>
      ) : large ? (
        <>
          <div className="notice">Large diff. Choose Full File for a scrollable overview.</div>
          <pre className="plain">{patch.text}</pre>
        </>
      ) : (
        <div dangerouslySetInnerHTML={{ __html: rendered }} className="patch" />
      )}
    </>
  )
}

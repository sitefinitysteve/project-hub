import { useRef, useLayoutEffect, useState } from 'react'
import type { CommandSpec, Project } from './model'

export type SidebarItem = { id: string; label: string; command?: CommandSpec }

// Keep a slot for Tests while the monitor is hidden. Commands can be renamed
// or removed without changing the identity of any other row.
export function sidebarItems(project: Project) {
  const items: SidebarItem[] = [
    { id: 'changes', label: 'Changes' },
    { id: 'tests', label: 'Tests' },
    ...project.commands.map((command) => ({
      id: 'command:' + command.id,
      label: command.name,
      command,
    })),
  ]
  if (!project.sidebarOrder?.length) return items
  const remaining = new Map(items.map((item) => [item.id, item]))
  const ordered: SidebarItem[] = []
  for (const id of project.sidebarOrder) {
    const item = remaining.get(id)
    if (item) {
      ordered.push(item)
      remaining.delete(id)
    }
  }
  // Place new commands after the last saved command, ahead of any trailing tools.
  let insert = ordered.length
  while (insert && !ordered[insert - 1].command) insert--
  ordered.splice(insert || ordered.length, 0, ...remaining.values())
  return ordered
}

// The two gaps touching the source both leave it in its original position.
function destination(from: number, gap: number) {
  return gap > from ? gap - 1 : gap
}

type Bounds = Pick<DOMRect, 'top' | 'bottom'>

export function projectGap(
  sections: Iterable<{ getBoundingClientRect(): Bounds }>,
  viewport: Bounds,
  y: number,
  from: number,
) {
  let gap = 0
  let line = viewport.top
  for (const section of sections) {
    const { top, bottom } = section.getBoundingClientRect()
    if (y < (top + bottom) / 2) {
      line = top
      break
    }
    line = bottom
    gap++
  }
  if (line < viewport.top || line > viewport.bottom || destination(from, gap) === from) return -1
  return gap
}

export function reordered<T>(items: T[], from: number, to: number) {
  if (from === to || items[from] === undefined || items[to] === undefined) return items
  const next = items.slice()
  next.splice(from, 1)
  next.splice(to, 0, items[from])
  return next
}

export function useProjectOrder(
  enabled: boolean,
  move: (from: number, to: number) => void,
  orderKey?: string,
) {
  const projectList = useRef<HTMLDivElement>(null)
  const projectPreview = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState(-1)
  const [gap, setGap] = useState(-1)
  const cancel = useRef<(() => void) | undefined>(undefined)
  const dragged = useRef(false)
  useLayoutEffect(() => () => cancel.current?.(), [enabled, orderKey])

  function preventDragClick(e: React.MouseEvent) {
    if (dragged.current && e.detail > 0) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  function begin(e: React.PointerEvent, from: number) {
    dragged.current = false
    if (!enabled || cancel.current || !e.isPrimary || e.button !== 0 || e.ctrlKey) return
    const handle = (e.target as Element).closest('button')
    if (!handle || handle.matches('.sub > button:not(:first-child)')) return
    const list = projectList.current!
    const container = list.closest<HTMLElement>('.projects')!
    const badge = projectPreview.current!
    let moving = false
    let currentGap = -1
    function showGap(gap: number) {
      currentGap = gap
      setGap(gap)
    }
    const events = new AbortController()
    const options = { signal: events.signal }
    let frame = 0
    let pointer = e.nativeEvent
    handle.setPointerCapture(e.pointerId)

    function movedEnough(event: PointerEvent) {
      return Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) >= 8
    }

    const stop = () => {
      events.abort()
      cancelAnimationFrame(frame)
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
      moving = false
      setSource(-1)
      showGap(-1)
      cancel.current = undefined
    }
    cancel.current = stop

    function locate() {
      const { clientX: x, clientY: y } = pointer
      const { left, right, top, bottom } = container.getBoundingClientRect()
      if (x < left || x >= right || y < top || y >= bottom) return { gap: -1, speed: 0 }
      const bounds = list.getBoundingClientRect()
      if (y < bounds.top || y >= bounds.bottom) return { gap: -1, speed: 0 }
      const speed = Math.max(0, 36 - (bottom - y)) - Math.max(0, 36 - (y - top))
      return { gap: projectGap(list.children, { top, bottom }, y, from), speed }
    }

    function track() {
      const target = locate()
      showGap(target.gap)
      if (!target.speed) return
      frame = requestAnimationFrame(() => {
        const before = container.scrollTop
        container.scrollTop += target.speed / 3
        if (container.scrollTop !== before) track()
      })
    }

    container.addEventListener(
      'scroll',
      () => {
        if (moving) showGap(locate().gap)
      },
      options,
    )
    handle.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== e.pointerId) return
        if (!moving && !movedEnough(event)) return
        dragged.current = true
        moving = true
        setSource(from)
        pointer = event
        badge.style.transform = `translate(${event.clientX + 14}px, ${event.clientY - 14}px)`
        cancelAnimationFrame(frame)
        track()
      },
      options,
    )
    handle.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId !== e.pointerId) return
        dragged.current ||= movedEnough(event)
        pointer = event
        const target = currentGap
        const commit = target >= 0 && event.button === 0 && locate().gap === target
        stop()
        if (commit) move(from, destination(from, target))
      },
      options,
    )
    handle.addEventListener('lostpointercapture', stop, options)
    handle.addEventListener('pointercancel', stop, options)
    window.addEventListener('blur', stop, options)
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          stop()
        }
      },
      { ...options, capture: true },
    )
  }

  return { source, gap, begin, projectList, projectPreview, preventDragClick }
}

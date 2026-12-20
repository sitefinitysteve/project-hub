import { onBeforeUnmount, shallowRef, useTemplateRef, watch, type Ref } from 'vue'
import type { Project } from './model'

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

export function reordered(projects: Project[], from: number, to: number) {
  if (from === to || !projects[from] || !projects[to]) return projects
  const next = projects.slice()
  next.splice(from, 1)
  next.splice(to, 0, projects[from])
  return next
}

export function useProjectOrder(enabled: Ref<boolean>, move: (from: number, to: number) => void) {
  const list = useTemplateRef<HTMLElement>('projectList')
  const preview = useTemplateRef<HTMLElement>('projectPreview')
  const source = shallowRef(-1)
  const gap = shallowRef(-1)
  let cancel: (() => void) | undefined

  watch(enabled, () => cancel?.())
  onBeforeUnmount(() => cancel?.())

  function begin(e: PointerEvent, from: number) {
    if (!enabled.value || cancel || !e.isPrimary || e.button !== 0 || e.ctrlKey) return
    const handle = e.currentTarget as HTMLElement
    const container = list.value!
    const badge = preview.value!
    const events = new AbortController()
    const options = { signal: events.signal }
    let frame = 0
    let pointer = e
    handle.setPointerCapture(e.pointerId)

    function stop() {
      events.abort()
      cancelAnimationFrame(frame)
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
      source.value = gap.value = -1
      cancel = undefined
    }
    cancel = stop

    function locate() {
      const { clientX: x, clientY: y } = pointer
      const { left, right, top, bottom } = container.getBoundingClientRect()
      if (x < left || x >= right || y < top || y >= bottom) return { gap: -1, speed: 0 }
      const speed = Math.max(0, 36 - (bottom - y)) - Math.max(0, 36 - (y - top))
      return { gap: projectGap(container.children, { top, bottom }, y, from), speed }
    }

    function track() {
      const target = locate()
      gap.value = target.gap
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
        if (source.value >= 0) gap.value = locate().gap
      },
      options,
    )
    handle.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== e.pointerId) return
        if (source.value < 0 && Math.abs(event.clientY - e.clientY) < 8) return
        source.value = from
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
        pointer = event
        const target = gap.value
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

  return { source, gap, begin }
}

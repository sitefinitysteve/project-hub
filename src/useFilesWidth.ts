import { useState } from 'react'

export function useFilesWidth(key: string) {
  const [filesWidth, setFilesWidth] = useState<number | undefined>(
    () => Number(localStorage.getItem(key)) || undefined,
  )

  function resizeFiles(e: React.PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return
    const divider = e.currentTarget as HTMLElement
    const files = divider.previousElementSibling as HTMLElement
    const start = files.getBoundingClientRect().width
    const bounds = getComputedStyle(files)
    const minimum = parseFloat(bounds.minWidth)
    const maximum = divider.parentElement!.clientWidth - 320
    let width = filesWidth
    divider.setPointerCapture(e.pointerId)
    divider.onpointermove = (event) => {
      width = Math.max(minimum, Math.min(maximum, start + event.clientX - e.clientX))
      files.style.width = width + 'px'
    }
    divider.onlostpointercapture = () => {
      divider.onpointermove = null
      if (width) {
        setFilesWidth(width)
        localStorage.setItem(key, String(width))
      }
    }
  }
  function resetFilesWidth() {
    setFilesWidth(undefined)
    localStorage.removeItem(key)
  }

  return { filesWidth, resizeFiles, resetFilesWidth }
}

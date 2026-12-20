import { shallowRef } from 'vue'

export function useFilesWidth(key: string) {
  const filesWidth = shallowRef(Number(localStorage.getItem(key)) || undefined)

  function resizeFiles(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return
    const divider = e.currentTarget as HTMLElement
    const files = divider.previousElementSibling as HTMLElement
    const start = files.getBoundingClientRect().width
    const bounds = getComputedStyle(files)
    const minimum = parseFloat(bounds.minWidth)
    const maximum = divider.parentElement!.clientWidth - 320
    divider.setPointerCapture(e.pointerId)
    divider.onpointermove = (event) => {
      filesWidth.value = Math.max(minimum, Math.min(maximum, start + event.clientX - e.clientX))
    }
    divider.onlostpointercapture = () => {
      divider.onpointermove = null
      if (filesWidth.value) localStorage.setItem(key, String(filesWidth.value))
    }
  }
  function resetFilesWidth() {
    filesWidth.value = undefined
    localStorage.removeItem(key)
  }

  return { filesWidth, resizeFiles, resetFilesWidth }
}

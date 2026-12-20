import type { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal } from '@xterm/xterm'

// A session can outlive its pane, and split panes can scroll out of view.
export function observeWebgl(host: HTMLElement, term: Terminal) {
  let addon: WebglAddon | undefined
  let intersecting = false
  let stopped = false
  const observer = new IntersectionObserver((entries) => {
    intersecting = entries[entries.length - 1].isIntersecting
    void update()
  })

  function release() {
    addon?.dispose()
    addon = undefined
  }

  function stop() {
    stopped = true
    observer.disconnect()
    document.removeEventListener('visibilitychange', update)
    release()
  }

  function visible() {
    return !stopped && intersecting && !document.hidden
  }

  async function update() {
    if (!visible()) return release()
    if (addon) return
    try {
      const { WebglAddon } = await import('@xterm/addon-webgl')
      if (!visible() || addon) return
      addon = new WebglAddon()
      // Disposing the addon restores xterm's DOM renderer on the same terminal.
      addon.onContextLoss(stop)
      term.loadAddon(addon)
    } catch (error) {
      stop()
      console.warn('WebGL unavailable, using the DOM terminal renderer.', error)
    }
  }

  observer.observe(host)
  document.addEventListener('visibilitychange', update)
  return stop
}

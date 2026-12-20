import { afterEach, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { observeWebgl } from './webgl'

vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    dispose = vi.fn()
    onContextLoss = (listener: () => void) => {
      this.loseContext = listener
    }
    loseContext?: () => void
  },
}))

function pane() {
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  let intersect: (visible: boolean) => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }])
      }
      observe() {}
      disconnect() {}
    },
  )
  const loadAddon = vi.fn()
  const stop = observeWebgl({} as HTMLElement, { loadAddon } as unknown as Terminal)
  return {
    stop,
    loadAddon,
    show: (visible: boolean) => intersect(visible),
    hideWindow(hidden: boolean) {
      page.hidden = hidden
      page.dispatchEvent(new Event('visibilitychange'))
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('accelerates only visible panes and releases the renderer on detach', async () => {
  const { show, hideWindow, stop, loadAddon } = pane()
  show(false)
  await vi.dynamicImportSettled()
  expect(loadAddon).not.toHaveBeenCalled()
  show(true)
  await vi.dynamicImportSettled()
  hideWindow(true)
  expect(loadAddon.mock.calls[0][0].dispose).toHaveBeenCalledOnce()
  hideWindow(false)
  await vi.dynamicImportSettled()
  show(false)
  expect(loadAddon.mock.calls[1][0].dispose).toHaveBeenCalledOnce()
  show(true)
  await vi.dynamicImportSettled()
  stop()
  expect(loadAddon.mock.calls[2][0].dispose).toHaveBeenCalledOnce()
})

it('ignores a pending renderer load if the pane closes or acceleration is disabled', async () => {
  const { show, stop, loadAddon } = pane()
  show(true)
  stop()
  await vi.dynamicImportSettled()
  expect(loadAddon).not.toHaveBeenCalled()
})

it.each(['activation failure', 'context loss'])(
  'stays on the DOM renderer after %s',
  async (failure) => {
    const { show, stop, loadAddon } = pane()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (failure === 'activation failure')
      loadAddon.mockImplementation(() => {
        throw new Error('WebGL2 unavailable')
      })
    show(true)
    await vi.dynamicImportSettled()
    const addon = loadAddon.mock.calls[0][0]
    if (failure === 'context loss') addon.loseContext()
    expect(addon.dispose).toHaveBeenCalledOnce()
    show(false)
    show(true)
    await vi.dynamicImportSettled()
    expect(loadAddon).toHaveBeenCalledOnce()
    stop()
    expect(addon.dispose).toHaveBeenCalledOnce()
  },
)

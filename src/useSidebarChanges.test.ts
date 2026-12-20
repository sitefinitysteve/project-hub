import { observable, runInAction } from 'mobx'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { createSidebarChanges } from './useSidebarChanges'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const ipc = vi.mocked(invoke)
const events = new EventTarget()
let stop: () => void
function start(...args: Parameters<typeof createSidebarChanges>) {
  const sidebar = createSidebarChanges(...args)
  stop = sidebar.start()
  return sidebar
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(events, { setInterval, clearInterval }))
  vi.stubGlobal('document', { hasFocus: () => true })
})
afterEach(() => {
  stop()
  ipc.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('combines both diffs and untracked files, clearing totals on a clean refresh', async () => {
  ipc.mockResolvedValueOnce(['/repo', '## main\0MM file\0?? new\0']).mockResolvedValueOnce({
    '+file': { added: 1, removed: 2 },
    '-file': { added: 2, removed: 3 },
    '-new': { added: 5, removed: 0 },
  })
  const { summaries } = start(
    () => ['/repo'],
    () => undefined,
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(ipc).toHaveBeenCalledWith('line_stats', {
    root: '/repo',
    staged: true,
    working: true,
    newFiles: ['new'],
  })
  expect(summaries.get('/repo')).toEqual({
    files: 2,
    lines: { added: 8, removed: 5, partial: false },
  })

  ipc.mockResolvedValueOnce(['/repo', '## main\0'])
  events.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(0)
  expect(summaries.size).toBe(0)
  expect(ipc).toHaveBeenCalledTimes(3)
})

it('skips collapsed projects and ignores late results after opening Changes', async () => {
  const state = observable({ paths: ['/one', '/two'], active: undefined as string | undefined })
  let finish!: (result: unknown) => void
  ipc.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
  const { summaries, updateSummary } = start(
    () => state.paths,
    () => state.active,
  )
  expect(ipc).toHaveBeenCalledTimes(1)
  runInAction(() => {
    state.active = '/one'
    state.paths = ['/one']
  })
  updateSummary('/one', { files: 2 })
  finish(['/one', '## main\0'])
  await vi.advanceTimersByTimeAsync(15000)
  expect(summaries.get('/one')).toEqual({ files: 2 })
  expect(ipc).toHaveBeenCalledTimes(1)

  ipc
    .mockResolvedValueOnce(['/one', '## main\0 M image\0'])
    .mockResolvedValueOnce({ '-image': null })
  runInAction(() => {
    state.active = undefined
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(summaries.get('/one')?.files).toBe(1)
  stop()
  events.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(15000)
  expect(ipc).toHaveBeenCalledTimes(3)
})

it('refreshes only the saved Explorer project without waiting for the timer', async () => {
  ipc.mockResolvedValueOnce(['/one', '## main\0']).mockResolvedValueOnce(['/two', '## main\0'])
  const { refreshPath, summaries } = start(
    () => ['/one', '/two'],
    () => undefined,
  )
  await vi.advanceTimersByTimeAsync(0)
  ipc.mockClear()
  ipc.mockResolvedValueOnce(['/one', '## main\0 M app.ts\0']).mockResolvedValueOnce({
    '-app.ts': { added: 1, removed: 0 },
  })
  refreshPath('/one')
  await vi.advanceTimersByTimeAsync(0)
  expect(ipc).toHaveBeenCalledTimes(2)
  expect(ipc).toHaveBeenCalledWith('status', { path: '/one' })
  expect(summaries.get('/one')?.lines?.added).toBe(1)
})

it('prefetches collapsed projects on hover intent and reuses cached or in-flight results on expand', async () => {
  const state = observable({ paths: [] as string[] })
  const { summaries, schedulePrefetch, cancelPrefetch, prefetch } = start(
    () => state.paths,
    () => undefined,
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(ipc).not.toHaveBeenCalled()

  // Brief hover across a project should not trigger a Git scan.
  schedulePrefetch('/hover')
  await vi.advanceTimersByTimeAsync(40)
  cancelPrefetch('/hover')
  await vi.advanceTimersByTimeAsync(100)
  expect(ipc).not.toHaveBeenCalled()

  // Hovering past the intent threshold prefetches status + line_stats before click.
  ipc.mockResolvedValueOnce(['/hover', '## main\0 M app.ts\0']).mockResolvedValueOnce({
    '-app.ts': { added: 160, removed: 143 },
  })
  schedulePrefetch('/hover')
  await vi.advanceTimersByTimeAsync(75)
  expect(ipc).toHaveBeenCalledTimes(2)
  expect(summaries.has('/hover')).toBe(false)

  // Expanding populates summaries immediately with zero additional IPC calls.
  runInAction(() => {
    state.paths = ['/hover']
  })
  expect(summaries.get('/hover')).toEqual({
    files: 1,
    lines: { added: 160, removed: 143, partial: false },
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(ipc).toHaveBeenCalledTimes(2)

  // Expanding while a prefetch is still in-flight reuses the in-flight scan.
  let finish!: (value: unknown) => void
  ipc
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce({ '-new.ts': { added: 4, removed: 0 } })
  prefetch('/inflight')
  runInAction(() => {
    state.paths = ['/hover', '/inflight']
  })
  finish(['/inflight', '## main\0?? new.ts\0'])
  await vi.advanceTimersByTimeAsync(0)
  expect(ipc).toHaveBeenCalledTimes(4)
  expect(summaries.get('/inflight')?.lines?.added).toBe(4)
})

import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useSidebarChanges } from './useSidebarChanges'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const ipc = vi.mocked(invoke)
const events = new EventTarget()
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
  vi.stubGlobal('window', Object.assign(events, { setInterval, clearInterval }))
  vi.stubGlobal('document', { hasFocus: () => true })
})
afterEach(() => {
  scope.stop()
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
  const { summaries } = scope.run(() =>
    useSidebarChanges(
      () => ['/repo'],
      () => undefined,
    ),
  )!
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
  const paths = shallowRef(['/one', '/two'])
  const active = shallowRef<string>()
  let finish!: (result: unknown) => void
  ipc.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
  const { summaries, updateSummary } = scope.run(() =>
    useSidebarChanges(
      () => paths.value,
      () => active.value,
    ),
  )!
  expect(ipc).toHaveBeenCalledTimes(1)
  active.value = '/one'
  paths.value = ['/one']
  await nextTick()
  updateSummary('/one', { files: 2 })
  finish(['/one', '## main\0'])
  await vi.advanceTimersByTimeAsync(15000)
  expect(summaries.get('/one')).toEqual({ files: 2 })
  expect(ipc).toHaveBeenCalledTimes(1)

  ipc
    .mockResolvedValueOnce(['/one', '## main\0 M image\0'])
    .mockResolvedValueOnce({ '-image': null })
  active.value = undefined
  await vi.advanceTimersByTimeAsync(0)
  expect(summaries.get('/one')?.files).toBe(1)
  scope.stop()
  events.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(15000)
  expect(ipc).toHaveBeenCalledTimes(3)
})

it('refreshes only the saved Explorer project without waiting for the timer', async () => {
  ipc.mockResolvedValueOnce(['/one', '## main\0']).mockResolvedValueOnce(['/two', '## main\0'])
  const { refreshPath, summaries } = scope.run(() =>
    useSidebarChanges(
      () => ['/one', '/two'],
      () => undefined,
    ),
  )!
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

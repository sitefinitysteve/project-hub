import { beforeEach, expect, it, vi } from 'vitest'
import { check, Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { createUpdates } from './updates'

vi.mock('@tauri-apps/plugin-updater', { spy: true })
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }))

const stop = vi.fn(async () => {})
const approve = vi.fn(async () => true)

beforeEach(() => {
  vi.clearAllMocks()
})

async function withUpdate() {
  const updates = createUpdates()
  const update = new Update({ rid: 1, currentVersion: '1.0.0', version: '1.0.1', rawJson: {} })
  update.download = vi.fn(async () => {})
  update.install = vi.fn(async () => {})
  update.close = vi.fn(async () => {})
  vi.mocked(check).mockResolvedValueOnce(update)
  await updates.checkForUpdates()
  return { ...updates, update }
}

it('distinguishes offline from current and skips duplicate checks', async () => {
  const updates = createUpdates()
  vi.mocked(check).mockRejectedValueOnce('Offline').mockResolvedValueOnce(null)
  await Promise.all([updates.checkForUpdates(), updates.checkForUpdates()])
  expect(check).toHaveBeenCalledTimes(1)
  expect(updates.state.status).toContain('Try again')
  await updates.checkForUpdates()
  expect(updates.state.status).toContain('up to date')
})

it('only advertises a new release until the user approves, and releases superseded handles', async () => {
  const { state, update, checkForUpdates, installUpdate } = await withUpdate()
  await installUpdate(async () => false, stop)
  expect(state.available?.version).toBe('1.0.1')
  expect(update.download).not.toHaveBeenCalled()
  expect(stop).not.toHaveBeenCalled()
  vi.mocked(check).mockResolvedValueOnce(null)
  await checkForUpdates()
  expect(state.available).toBeNull()
  expect(update.close).toHaveBeenCalledOnce()
})

it('keeps commands running when the download fails verification', async () => {
  const { update, installUpdate, state } = await withUpdate()
  vi.mocked(update.download).mockRejectedValueOnce('Invalid signature')
  await installUpdate(approve, stop)
  expect(stop).not.toHaveBeenCalled()
  expect(update.install).not.toHaveBeenCalled()
  expect(relaunch).not.toHaveBeenCalled()
  expect(state.installing).toBe(false)
  expect(state.status).toContain('Couldn’t install')
  expect(update.close).toHaveBeenCalledOnce()
})

it('downloads once, reports progress, stops commands, installs and restarts in order', async () => {
  const { update, installUpdate, state, checkForUpdates } = await withUpdate()
  vi.mocked(update.download).mockImplementationOnce(async (progress) => {
    progress?.({ event: 'Started', data: { contentLength: 100 } })
    progress?.({ event: 'Progress', data: { chunkLength: 32 } })
    expect(state.status).toContain('32%')
    expect(stop).not.toHaveBeenCalled()
  })
  await Promise.all([installUpdate(approve, stop), installUpdate(approve, stop), checkForUpdates()])
  expect(check).toHaveBeenCalledOnce()
  expect(approve).toHaveBeenCalledOnce()
  expect(update.download).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledBefore(vi.mocked(update.install))
  expect(update.install).toHaveBeenCalledBefore(vi.mocked(relaunch))
  expect(relaunch).toHaveBeenCalledOnce()
})

it('asks for a manual restart if relaunch fails after installation', async () => {
  const { state, installUpdate } = await withUpdate()
  vi.mocked(relaunch).mockRejectedValueOnce('Restart failed')
  await installUpdate(approve, stop)
  expect(state.status).toContain('reopen')
  expect(state.installed).toBe(true)
})

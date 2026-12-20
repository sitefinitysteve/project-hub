import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { importConfiguration, exportConfiguration } from './configuration'
import { newCommand } from './model'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }))

const command = { ...newCommand(), name: 'Serve', script: 'npm run dev', autoStart: true }
const projects = [{ id: 'p', path: '/example', commands: [command] }]
const backup = { projects, sidebarWidth: 320, diffView: 'Split', hardwareAcceleration: false }

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn().mockReturnValue('Split'), setItem: vi.fn() })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('exports the entire project list and display preferences', async () => {
  await exportConfiguration(projects, 320, false)
  expect(invoke).toHaveBeenCalledWith('export_configuration', backup)
})

it('confirms auto-start and saves the exact configuration without running commands', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(backup)
  vi.mocked(confirm).mockResolvedValueOnce(true)
  expect(await importConfiguration()).toEqual(backup)
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining('1 command will start automatically'),
    expect.anything(),
  )
  expect(vi.mocked(invoke).mock.calls).toEqual([['import_configuration'], ['save', { projects }]])
  expect(localStorage.setItem).toHaveBeenCalledWith('sidebar', '320')
  expect(localStorage.setItem).toHaveBeenCalledWith('view', 'Split')
  expect(localStorage.setItem).toHaveBeenCalledWith('hardwareAcceleration', 'false')
})

it('preserves display settings when importing a plain projects.json', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(projects)
  vi.mocked(confirm).mockResolvedValueOnce(true)
  expect((await importConfiguration())?.projects).toEqual(projects)
  expect(localStorage.setItem).not.toHaveBeenCalled()
})

it('leaves the current configuration alone on either cancellation', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(null).mockResolvedValueOnce(backup)
  vi.mocked(confirm).mockResolvedValueOnce(false)
  expect(await importConfiguration()).toBeUndefined()
  expect(await importConfiguration()).toBeUndefined()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(vi.mocked(invoke).mock.calls).toEqual([['import_configuration'], ['import_configuration']])
  expect(localStorage.setItem).not.toHaveBeenCalled()
})

it('rejects invalid preferences before saving any projects', async () => {
  vi.mocked(invoke).mockResolvedValueOnce({ ...backup, sidebarWidth: -1 })
  await expect(importConfiguration()).rejects.toThrow('Invalid display settings')
  expect(confirm).not.toHaveBeenCalled()
  expect(invoke).toHaveBeenCalledTimes(1)
})

it('keeps display preferences when the settings file cannot be saved', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(backup).mockRejectedValueOnce('Save failed')
  vi.mocked(confirm).mockResolvedValueOnce(true)
  await expect(importConfiguration()).rejects.toBe('Save failed')
  expect(localStorage.setItem).not.toHaveBeenCalled()
})

it('still returns saved projects if display preferences cannot be written', async () => {
  vi.mocked(invoke).mockResolvedValueOnce(backup)
  vi.mocked(confirm).mockResolvedValueOnce(true)
  vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
    throw new Error('Storage full')
  })
  expect(await importConfiguration()).toEqual({ projects, warning: expect.any(String) })
  expect(invoke).toHaveBeenCalledWith('save', { projects })
})

it('rejects a missing prerequisite before saving an imported project', async () => {
  const broken = { ...command, dependencies: ['missing'] }
  vi.mocked(invoke).mockResolvedValueOnce([{ ...projects[0], commands: [broken] }])
  await expect(importConfiguration()).rejects.toThrow('Missing dependency')
  expect(confirm).not.toHaveBeenCalled()
  expect(invoke).toHaveBeenCalledTimes(1)
})

// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { configure } from 'mobx'
import { invoke, type Channel } from '@tauri-apps/api/core'
import { sessions } from './sessions'
import { newCommand } from './model'
import App from './App'
import type { Usage } from './builds'

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
  Channel: class {
    id = 1
  },
}))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '1.0.0' }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async () => vi.fn(),
    onDragDropEvent: async () => vi.fn(),
  }),
}))
vi.mock('@tauri-apps/api/menu', () => ({
  CheckMenuItem: { new: async () => ({}) },
  Menu: { new: async () => ({ setAsAppMenu: vi.fn(), setAsWindowMenu: vi.fn() }) },
}))
vi.mock('@xterm/xterm', () => ({ Terminal: class {} }))
vi.mock('./webgl', () => ({ observeWebgl: () => vi.fn() }))
vi.mock('./monaco', () => ({
  openEditor: (_el: HTMLElement, _path: string, text: string, change: (v: number) => void) => {
    const input = document.createElement('textarea')
    input.value = text
    input.setAttribute('aria-label', 'Mock editor')
    input.oninput = () => change(2)
    _el.append(input)
    return {
      version: () => 1,
      text: () => input.value,
      dispose: () => input.remove(),
      focus: () => input.focus(),
    }
  },
}))
const ipc = vi.mocked(invoke)
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const key = (key: string, shiftKey = false) =>
  fireEvent.keyDown(document, { key, metaKey: true, shiftKey })
beforeEach(() => {
  configure({ enforceActions: 'never' })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const command = { ...newCommand(), name: 'Serve', script: 'npm run dev' }
  let text = '# Read me'
  ipc.mockImplementation(async (cmd, args) => {
    switch (cmd) {
      case 'load':
        return [{ id: 'app', path: '/tmp/demo', commands: [command] }]
      case 'status':
        return ['/tmp/demo', '## main\0']
      case 'push_target':
        return { remote: 'origin', publish: true }
      case 'list_folders':
        return { '': { Ok: [{ name: 'README.md', folder: false }] } }
      case 'read_text':
        return text
      case 'save_text':
        text = (args as { text: string }).text
        return
      case 'discover':
        return [
          { file: 'package.json', runner: 'npm', directory: '', scripts: [['test', 'vitest']] },
          {
            file: '.vscode/tasks.json',
            runner: null,
            directory: '',
            scripts: [
              ['Duplicate', 'npm test'],
              ['Web test', 'npm test', 'apps/web'],
            ],
          },
        ]
      default:
        return
    }
  })
})
afterEach(() => {
  cleanup()
  ipc.mockReset()
  sessions.clear()
  localStorage.clear()
})

it('loads a project and imports scripts as stopped commands without starting either session', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  key('i', true)
  fireEvent.click(await screen.findByRole('checkbox', { name: /vitest/ }))
  expect(screen.getByRole('checkbox', { name: /Duplicate/ })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('checkbox', { name: /Web test.*apps\/web/ }))
  click('Import 2')
  await screen.findByTitle('npm run test')
  expect(ipc).toHaveBeenCalledWith('save', {
    projects: [
      expect.objectContaining({
        commands: [
          expect.objectContaining({ name: 'Serve' }),
          expect.objectContaining({ name: 'npm run test', autoStart: false, autoRestart: false }),
          expect.objectContaining({
            name: 'Web test',
            script: 'npm test',
            directory: 'apps/web',
            autoStart: false,
            autoRestart: false,
          }),
        ],
      }),
    ],
  })
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'start')).toBe(false)
  expect(sessions.size).toBe(3)
  fireEvent.click(screen.getByTitle('Project options'))
  click('Rename Project…')
  fireEvent.change(screen.getByPlaceholderText('demo'), { target: { value: 'Renamed' } })
  click('Save')
  await screen.findByText('Renamed')
  expect(ipc.mock.calls.filter(([cmd]) => cmd === 'save')).toHaveLength(2)
})

it('names the detected editor and saves another installed one', async () => {
  const fallback = ipc.getMockImplementation()!
  const zed = '/Applications/Zed.app'
  ipc.mockImplementation(async (cmd, args) =>
    cmd === 'installed_editors'
      ? [
          { name: 'VS Code Insiders', path: '/Applications/Visual Studio Code - Insiders.app' },
          { name: 'Zed', path: zed },
        ]
      : fallback(cmd, args),
  )
  render(<App />)
  await screen.findByText('Ready to run')
  fireEvent.click(screen.getByTitle('Project options'))
  await screen.findByRole('button', { name: 'Open in VS Code Insiders' })
  click('Configure Open In…')
  fireEvent.change(await screen.findByRole('combobox', { name: 'Installed editors' }), {
    target: { value: zed },
  })
  click('Save')
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith('save', {
      projects: [expect.objectContaining({ editorApp: zed })],
    }),
  )
  fireEvent.click(screen.getByTitle('Project options'))
  await screen.findByRole('button', { name: 'Open in Zed' })
})

it('switches between the terminal, Explorer, Markdown, editing and Changes', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  key('e', true)
  fireEvent.click(await screen.findByText('README.md'))
  await screen.findByRole('heading', { name: 'Read me' })
  click('Edit')
  fireEvent.input(await screen.findByLabelText('Mock editor'), { target: { value: '# Updated' } })
  key('s')
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith('save_text', {
      id: 'app',
      path: 'README.md',
      original: '# Read me',
      text: '# Updated',
    }),
  )
  click('Done')
  await screen.findByRole('heading', { name: 'Updated' })
  key('g', true)
  await screen.findByText('Working tree clean')
  click('Serve')
  await screen.findByText('Ready to run')
})

it('clears a finished command and closes its pane from the header', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  const session = [...sessions.values()][0]
  const term = { clear: vi.fn(), focus: vi.fn(), dispose: vi.fn(), open: vi.fn() }
  act(() => {
    session.term = term as unknown as typeof session.term
    session.phase = 'Running'
  })
  click('Clear')
  expect(term.clear).toHaveBeenCalledOnce()
  expect(session.phase).toBe('Running')
  act(() => {
    session.phase = 'Stopped'
  })
  click('Clear')
  expect(term.dispose).toHaveBeenCalledOnce()
  expect(session.phase).toBe('Ready')
  await screen.findByText('Ready to run')
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  click('Close Serve pane')
  await screen.findByText('Working tree clean')
  click('Serve')
  await screen.findByText('Ready to run')
})

it('shows live project size even when the project has no Rust builds', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  const watch = ipc.mock.calls.filter(([cmd]) => cmd === 'watch_builds').at(-1)
  const { channel } = watch![1] as { channel: Channel<Usage> }
  const report = (projectBytes: number) =>
    act(() =>
      channel.onmessage({
        project: 'app',
        includedInTotal: true,
        folders: [],
        projectBytes,
        partial: false,
        live: true,
        outputs: [],
      }),
    )
  report(2_000_000)
  await screen.findByRole('button', { name: 'Project Size for demo · 2 MB' })
  report(3_000_000)
  await screen.findByRole('button', { name: 'Project Size for demo · 3 MB' })
  fireEvent.change(screen.getByLabelText('Filter projects and commands'), {
    target: { value: 'no-match' },
  })
  expect(screen.getByText('No matches')).toBeTruthy()
  expect(screen.getByText('All Projects').parentElement?.textContent).toContain('3 MB')
})

it('monitors a project log independently of commands, hides one run and restores it from the menu', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  const menu = () => fireEvent.click(screen.getByTitle('Project options'))
  menu()
  click('Test Monitor…')
  const input = await screen.findByLabelText('Test log')
  fireEvent.change(input, { target: { value: '../private.log' } })
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  fireEvent.change(input, { target: { value: 'logs/checks.log' } })
  fireEvent.click(screen.getByRole('switch'))
  click('Save')
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith(
      'watch_tests',
      expect.objectContaining({
        projects: [
          {
            id: 'app',
            name: 'demo',
            root: '/tmp/demo',
            settings: { path: 'logs/checks.log', onlyActive: true, notifications: 'failures' },
          },
        ],
      }),
    ),
  )
  const watch = ipc.mock.calls.filter(([cmd]) => cmd === 'watch_tests').at(-1)!
  const { channel } = watch[1] as { channel: Channel<import('./testMonitor').TestRun> }
  const send = (phase: 'running' | 'failed' | 'passed', run: number) =>
    act(() =>
      channel.onmessage({
        project: 'app',
        path: 'logs/checks.log',
        run,
        modified: run,
        phase,
        suite: 'Unit & feature',
        passed: 5744,
        failed: phase === 'failed' ? 1 : 0,
        blocked: phase === 'failed',
        duration: null,
        output: 'Assertion in CheckoutTest.php:103',
      }),
    )
  send('running', 1)
  expect(screen.getByText('Running')).toBeTruthy()
  send('failed', 1)
  click(/Tests.*1 failed/)
  await screen.findByText('Commit blocked')
  expect(screen.getByLabelText('Test output').textContent).toBe('Assertion in CheckoutTest.php:103')
  expect(
    screen.getByRole('main').contains(screen.getByRole('region', { name: 'Test results' })),
  ).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: /Tests.*1 failed/ }).getAttribute('aria-current')).toBe(
    'page',
  )
  click('Test monitor settings')
  await screen.findByRole('dialog', { name: 'Test Monitor' })
  click('Cancel')
  expect(screen.getByText('Commit blocked')).toBeTruthy()
  click('Serve')
  await screen.findByText('Ready to run')
  fireEvent.click(screen.getByTitle('Hide this test run'))
  send('failed', 1)
  expect(screen.queryByText('1 failed')).toBeNull()
  menu()
  click('Show Tests')
  expect(screen.getByText('1 failed')).toBeTruthy()
  fireEvent.click(screen.getByTitle('Hide this test run'))
  send('running', 2)
  expect(screen.getByText('Running')).toBeTruthy()
  send('passed', 2)
  expect(screen.queryByTitle('Hide this test run')).toBeNull()
  menu()
  click('Show Tests')
  expect(screen.getByText(/5.744 passed/)).toBeTruthy()
  menu()
  click('Test Monitor…')
  click('Stop monitoring')
  await waitFor(() => expect(screen.queryByTitle('Hide this test run')).toBeNull())
  send('failed', 3)
  expect(screen.queryByText('1 failed')).toBeNull()
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'start')).toBe(false)
})

it('automatically discovers a test log, shows its actual path and remembers when stopped', async () => {
  const view = render(<App />)
  await screen.findByText('Ready to run')
  const subscription = () =>
    ipc.mock.calls.filter(([cmd]) => cmd === 'watch_tests').at(-1)![1] as {
      projects: unknown[]
      channel: Channel<import('./testMonitor').TestRun>
    }
  const { projects } = subscription()
  expect(projects).toEqual([
    {
      id: 'app',
      name: 'demo',
      root: '/tmp/demo',
      settings: { path: '', notifications: 'failures', onlyActive: false },
    },
  ])
  const report = (path: string, command?: string) =>
    act(() =>
      subscription().channel.onmessage({
        project: 'app',
        path,
        command,
        run: 1,
        modified: path ? 1 : 0,
        phase: path || command ? 'running' : 'waiting',
        suite: '',
        passed: null,
        failed: null,
        duration: null,
        blocked: false,
        output: '',
      }),
    )
  report('')
  expect(screen.queryByTitle('Hide this test run')).toBeNull()
  const settings = () => {
    fireEvent.click(screen.getByTitle('Project options'))
    click('Test Monitor…')
  }
  settings()
  await screen.findByText(/watches test commands automatically/)
  const path = 'storage/logs/gate/pre-commit.log'
  report(path)
  expect(screen.getByLabelText('Test log')).toHaveProperty('value', path)
  expect(screen.getByText('Detected automatically')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Test log'), { target: { value: 'logs/tests.log' } })
  click('Use automatic detection')
  expect(screen.getByLabelText('Test log')).toHaveProperty('value', path)
  click('Save')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByText('Running')).toBeTruthy()
  expect(ipc).toHaveBeenCalledWith('save', {
    projects: [expect.objectContaining({ testMonitor: expect.objectContaining({ path: '' }) })],
  })
  click(/Tests.*Running/)
  await screen.findByText('Waiting for test output…')
  report('')
  expect(screen.getByRole('button', { name: /Tests.*Waiting/ }).getAttribute('aria-current')).toBe(
    'page',
  )
  click('Close test results')
  expect(screen.queryByTitle('Hide this test run')).toBeNull()
  report('', 'npm test')
  click(/Tests.*Running/)
  await screen.findByText('npm test')
  expect(screen.queryByRole('dialog')).toBeNull()
  click('Changes')
  await screen.findByText('Working tree clean')
  click(/Tests.*Running/)
  await screen.findByText('npm test')
  settings()
  click('Stop monitoring')
  await waitFor(() => expect(screen.queryByTitle('Hide this test run')).toBeNull())
  await screen.findByText('Working tree clean')
  const saved = ipc.mock.calls.filter(([cmd]) => cmd === 'save').at(-1)![1] as {
    projects: unknown[]
  }
  expect(saved.projects).toEqual([
    expect.objectContaining({ testMonitor: expect.objectContaining({ disabled: true }) }),
  ])
  expect(ipc).toHaveBeenCalledWith('watch_tests', expect.objectContaining({ projects: [] }))
  view.unmount()
  const original = ipc.getMockImplementation()!
  ipc.mockClear()
  ipc.mockImplementation((cmd, args) =>
    cmd === 'load' ? Promise.resolve(saved.projects) : original(cmd, args),
  )
  render(<App />)
  await screen.findByText('Ready to run')
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'watch_tests')).toBe(false)
  settings()
  click('Start monitoring')
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith('watch_tests', expect.objectContaining({ projects })),
  )
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'start')).toBe(false)
})

function showWaitingRun() {
  const { channel } = ipc.mock.calls.filter(([cmd]) => cmd === 'watch_tests').at(-1)![1] as {
    channel: Channel<Partial<import('./testMonitor').TestRun>>
  }
  act(() =>
    channel.onmessage({
      project: 'app',
      path: 'test.log',
      phase: 'waiting',
      run: 1,
      modified: 1,
    }),
  )
}
const sidebarOrder = () =>
  screen
    .getAllByRole('button', { name: /^Reorder / })
    .map((el) => el.getAttribute('aria-label')!.slice(8))

it('keeps a hidden Tests row in its slot when commands move across it and back', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  showWaitingRun()
  fireEvent.click(screen.getByTitle('Hide this test run'))
  const grip = screen.getByLabelText('Reorder Serve')
  fireEvent.keyDown(grip, { key: 'ArrowUp', altKey: true })
  await waitFor(() => expect(sidebarOrder()).toEqual(['Serve', 'Changes']))
  fireEvent.keyDown(grip, { key: 'ArrowDown', altKey: true })
  await waitFor(() => expect(sidebarOrder()).toEqual(['Changes', 'Serve']))
  fireEvent.click(screen.getByTitle('Project options'))
  click('Show Tests')
  expect(sidebarOrder()).toEqual(['Changes', 'Tests', 'Serve'])
})

it('ignores a captured click after a horizontal drag but accepts the next regular click', async () => {
  render(<App />)
  await screen.findByText('Ready to run')
  const changes = screen.getByRole('button', { name: 'Changes' })
  changes.setPointerCapture = vi.fn()
  changes.hasPointerCapture = () => false
  const start = { pointerId: 1, isPrimary: true, button: 0, clientX: 80, clientY: 120 }
  const end = { ...start, clientX: 430 }
  fireEvent.pointerDown(changes, start)
  fireEvent.pointerMove(changes, end)
  fireEvent.pointerUp(changes, end)
  fireEvent.click(changes, { ...end, detail: 1 })
  expect(screen.getByRole('region', { name: 'Serve' })).toBeTruthy()
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'save')).toBe(false)
  fireEvent.pointerDown(changes, start)
  fireEvent.pointerUp(changes, start)
  fireEvent.click(changes, { ...start, detail: 1 })
  await screen.findByText('Working tree clean')
})

it('saves sidebar rows per project without starting commands or changing the active pane', async () => {
  const commands = ['Serve', 'Build'].map((name) => ({
    ...newCommand(),
    id: name,
    name,
    script: name,
  }))
  let saved: import('./model').Project[] = [
    { id: 'app', path: '/tmp/demo', commands },
    {
      id: 'other',
      path: '/tmp/other',
      commands: [{ ...newCommand(), name: 'Watch', script: 'watch' }],
    },
  ]
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd === 'load') return structuredClone(saved)
    if (cmd === 'save') saved = JSON.parse(JSON.stringify(args)).projects
  })
  const view = render(<App />)
  await screen.findByText('Ready to run')
  showWaitingRun()
  const down = (name: string) =>
    fireEvent.keyDown(screen.getByLabelText('Reorder ' + name), { key: 'ArrowDown', altKey: true })
  down('Tests')
  await waitFor(() =>
    expect(sidebarOrder()).toEqual(['Changes', 'Serve', 'Tests', 'Build', 'Changes', 'Watch']),
  )
  down('Tests')
  await waitFor(() =>
    expect(sidebarOrder()).toEqual(['Changes', 'Serve', 'Build', 'Tests', 'Changes', 'Watch']),
  )
  fireEvent.click(screen.getByTitle('Hide this test run'))
  down('Serve')
  await waitFor(() =>
    expect(sidebarOrder()).toEqual(['Changes', 'Build', 'Serve', 'Changes', 'Watch']),
  )
  expect(saved[0].sidebarOrder).toEqual(['changes', 'command:Build', 'command:Serve', 'tests'])
  expect(saved[1].sidebarOrder).toBeUndefined()
  expect(screen.getByRole('region', { name: 'Serve' })).toBeTruthy()
  key('1')
  expect(screen.getByRole('region', { name: 'Build' })).toBeTruthy()
  view.unmount()
  sessions.clear()
  render(<App />)
  await screen.findByText('Ready to run')
  showWaitingRun()
  fireEvent.click(screen.getAllByTitle('Project options')[0])
  click('Show Tests')
  expect(sidebarOrder()).toEqual(['Changes', 'Build', 'Serve', 'Tests', 'Changes', 'Watch'])
  fireEvent.change(screen.getByLabelText('Filter projects and commands'), {
    target: { value: 'Serve' },
  })
  expect(screen.queryByLabelText('Reorder Serve')).toBeNull()
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'start')).toBe(false)
})

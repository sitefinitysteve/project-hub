import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { accessKey, connectionPrompt, dispatch } from './agents'
import { Session, sessions } from './sessions'
import { newCommand, type Project } from './model'
import { dependencyError, serviceError } from './services'

const grants = new Map<string, string>()
function project(id: string) {
  const p: Project = {
    id,
    path: '/tmp/' + id,
    commands: [{ ...newCommand(), name: 'Serve', notifications: 'None', script: 'echo ready' }],
  }
  for (const c of p.commands) sessions.set(c.id, new Session(p, c, vi.fn()))
  return p
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => grants.get(key) })
  vi.stubGlobal('window', globalThis)
})
afterEach(() => {
  sessions.forEach((s) => s.dispose())
  sessions.clear()
  grants.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  '/Applications/Project Hub.app/Contents/MacOS/ph',
  String.raw`C:\Program Files\Project Hub\ph.exe`,
])('provides a local MCP setup and read-only test for %s', (path) => {
  const prompt = connectionPrompt(path)
  expect(JSON.parse(prompt.split('\n\n')[1])).toEqual({ command: path, args: ['mcp'] })
  expect(prompt).toContain('list_projects')
  expect(prompt).toContain('get_project_status')
  expect(prompt).not.toMatch(/get_logs|(?:start|stop|restart)_command|agents\.json/)
})

it('isolates unshared projects and rejects mutations until explicitly enabled', async () => {
  const p = project('app'),
    other = project('private')
  const all = [p, other]
  expect(await dispatch({ action: 'projects' }, all, false)).toEqual({ projects: [] })
  grants.set(accessKey(p), 'read')
  await expect(dispatch({ action: 'status', project: 'private' }, all, false)).rejects.toThrow(
    'No shared',
  )
  const status = await dispatch({ action: 'status', project: 'app' }, all, false)
  expect(status).toMatchObject({ commands: [{ name: 'Serve', ready: false }] })
  expect(JSON.stringify(status)).not.toContain('echo ready')
  for (const action of ['start', 'restart', 'stop'] as const) {
    await expect(dispatch({ action, command: 'Serve' }, all, false)).rejects.toThrow(
      'Control is disabled',
    )
  }
  grants.set(accessKey(p), 'control')
  await expect(dispatch({ action: 'start', command: 'Serve' }, all, true)).rejects.toThrow(
    'Finish editing',
  )
  grants.set(accessKey(other), 'read')
  await expect(dispatch({ action: 'logs', command: 'Serve' }, all, false)).rejects.toThrow(
    'Ambiguous',
  )
  expect(await dispatch({ action: 'logs', command: 'Serve', project: 'app' }, all, false)).toEqual({
    id: p.commands[0].id,
    output: '',
  })
})

it('does not start a waiting command after it has been stopped', async () => {
  const p = project('app')
  const dependency = p.commands[0]
  const command = { ...newCommand(), name: 'Worker', dependencies: [dependency.id] }
  p.commands.push(command)
  const server = sessions.get(dependency.id)!
  server.phase = 'Starting'
  sessions.set(command.id, new Session(p, command, vi.fn()))
  const worker = sessions.get(command.id)!
  const start = worker.start()
  expect(worker.phase).toBe('Waiting')
  worker.stop()
  server.phase = 'Running'
  await start
  expect(worker.phase).toBe('Stopped')
  expect(worker.term).toBeUndefined()
})

it('cancels a command stopped while the terminal is loading', async () => {
  const p = project('app')
  const session = sessions.get(p.commands[0].id)!
  const start = session.start()
  expect(session.phase).toBe('Starting')
  session.stop()
  await start
  expect(session.phase).toBe('Stopped')
  expect(session.term).toBeUndefined()
})

it('waits on readiness and respects deadlines and stopped sessions', async () => {
  vi.useFakeTimers()
  const p = project('app')
  const s = sessions.get(p.commands[0].id)!
  s.phase = 'Starting'
  const wait = s.waitReady(2)
  s.phase = 'Running'
  await wait
  s.command.healthPath = '/health'
  expect(s.ready).toBe(false)
  const timeout = expect(s.waitReady(1)).rejects.toThrow('timed out')
  await vi.advanceTimersByTimeAsync(1000)
  await timeout
  s.phase = 'Stopped'
  await expect(s.waitReady(30)).rejects.toThrow('not running')
})

it('validates service details and dependency chains before execution', () => {
  const a = { ...newCommand(), name: 'A' },
    b = { ...newCommand(), name: 'B', dependencies: [a.id] }
  expect(dependencyError(b, [a, b])).toBe('')
  expect(dependencyError(b, [b])).toContain('Missing')
  a.dependencies = [b.id]
  expect(dependencyError(a, [a, b])).toContain('Circular')
  expect(serviceError({ ...a, healthPath: '/health' })).toContain('service URL')
  expect(serviceError({ ...a, serviceUrl: 'file:///tmp' })).toContain('HTTP')
  expect(serviceError({ ...a, serviceUrl: 'https://app.test', healthPath: '/up' })).toBe('')
})

it('reads bounded plain text from real xterm scrollback including soft wraps', async () => {
  const term = new Terminal({ cols: 6, rows: 4 })
  const p = project('app')
  const s = sessions.get(p.commands[0].id)!
  s.term = term
  await new Promise<void>((resolve) =>
    term.write('old\r\n\x1b[32mServer ready\x1b[0m\r\nnext\r\n', resolve),
  )
  expect(s.logs(2)).toBe('Server ready\nnext')
  expect(s.logs(1)).toBe('next')
})

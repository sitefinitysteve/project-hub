import { Channel, invoke } from '@tauri-apps/api/core'
import { basename, parseStatus, title, type Project } from './model'
import { sessions } from './sessions'

export type Access = 'off' | 'read' | 'control'

export function connectionPrompt(executable: string) {
  return [
    'Connect this client to Project Hub. If the project_hub MCP server is missing, add it locally using stdio. Preserve my other servers and keep the setup out of Git.',
    JSON.stringify({ command: executable, args: ['mcp'] }),
    'Use project_hub to call list_projects, then get_project_status for each shared project. Show me the project names, access levels and running commands. Don’t read logs, change access or start, stop or restart anything.',
    'If you can’t configure MCP or need a reload, tell me the next step. Only confirm the connection after a successful tool call.',
  ].join('\n\n')
}

type Request =
  | { action: 'projects' }
  | { action: 'status' | 'changes'; project: string }
  | ({ command: string; project?: string | null } & (
      | { action: 'logs'; tail?: number | null }
      | { action: 'wait'; timeout?: number | null }
      | { action: 'start' | 'stop' | 'restart' }
    ))
interface Job {
  id: string
  request: Request
}

export function accessKey(p: Project) {
  return 'agents:' + JSON.stringify([p.id, p.path])
}
export function accessOf(p: Project): Access {
  const value = localStorage.getItem(accessKey(p))
  return value === 'read' || value === 'control' ? value : 'off'
}

function resolve<T extends { id: string }>(
  items: T[],
  query: string,
  names: (item: T) => string[],
) {
  const exact = items.find((item) => item.id === query)
  if (exact) return exact
  const matches = items.filter((item) =>
    names(item).some((name) => name.toLowerCase() === query.toLowerCase()),
  )
  if (matches.length !== 1)
    throw new Error(matches.length ? 'Ambiguous name. Use the ID.' : 'No shared match found.')
  return matches[0]
}

function snapshot(id: string) {
  const session = sessions.get(id)
  if (!session) throw new Error('Session unavailable')
  const { command: c, phase, ready, exitCode, reason, readiness } = session
  return {
    id,
    name: c.name,
    description: c.description,
    serviceUrl: c.serviceUrl,
    healthPath: c.healthPath,
    readyText: c.readyText,
    dependencies: c.dependencies ?? [],
    phase,
    reason,
    ready,
    readiness,
    exitCode,
  }
}

export async function dispatch(request: Request, all: Project[], busy: boolean) {
  const shared = all.filter((p) => accessOf(p) !== 'off')
  if (request.action === 'projects')
    return {
      projects: shared.map((p) => ({
        id: p.id,
        name: title(p),
        path: p.path,
        access: accessOf(p),
      })),
    }
  const project =
    request.project == null
      ? undefined
      : resolve(shared, request.project, (p) => [title(p), basename(p.path)])
  if (request.action === 'status' || request.action === 'changes') {
    if (!project) throw new Error('Specify a project')
    if (request.action === 'status')
      return { project: project.id, commands: project.commands.map((c) => snapshot(c.id)) }
    const [root, data] = await invoke<[string, string]>('status', { path: project.path })
    const { branch, files } = parseStatus(data)
    return {
      root,
      branch,
      staged: files.filter((f) => f.staged),
      changes: files.filter((f) => !f.staged),
    }
  }
  if (!('command' in request)) throw new Error('Unknown request')
  const command = resolve(
    (project ? [project] : shared).flatMap((p) => p.commands),
    request.command,
    (c) => [c.name],
  )
  const s = sessions.get(command.id)
  if (!s || s.command !== command) throw new Error('Session unavailable')
  switch (request.action) {
    case 'logs': {
      const tail = request.tail ?? 100
      if (tail < 1 || tail > 500) throw new Error('Choose 1 to 500 lines')
      return { id: command.id, output: s.logs(tail) }
    }
    case 'wait': {
      const seconds = request.timeout ?? 30
      if (seconds < 1 || seconds > 60) throw new Error('Choose 1 to 60 seconds')
      await s.waitReady(seconds)
      if (accessOf(s.project) === 'off' || sessions.get(command.id) !== s)
        throw new Error('Session unavailable')
      break
    }
    default:
      if (accessOf(s.project) !== 'control') throw new Error('Control is disabled for this project')
      if (busy) throw new Error('Finish editing or closing Project Hub first')
      if (request.action === 'stop') s.stop()
      else if (request.action === 'restart') s.stop(true)
      else if (request.action === 'start') void s.start()
      else throw new Error('Unknown operation')
  }
  return snapshot(command.id)
}

export function configureBridge(projects: () => Project[], busy: () => boolean) {
  const channel = new Channel<Job>()
  channel.onmessage = async ({ id, request }) => {
    const reply = await dispatch(request, projects(), busy()).then(
      (Ok) => ({ Ok }),
      (e) => ({ Err: String(e) }),
    )
    await invoke('agent_reply', { id, reply })
  }
  return invoke('agent_bridge', { enabled: projects().some((p) => accessOf(p) !== 'off'), channel })
}

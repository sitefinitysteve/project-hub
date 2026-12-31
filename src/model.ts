export interface CommandSpec {
  id: string
  name: string
  script: string
  directory: string
  autoStart: boolean
  autoRestart: boolean
  notifications: 'All' | 'Important' | 'None'
  patterns: string[]
  description?: string
  serviceUrl?: string
  healthPath?: string
  readyText?: string
  dependencies?: string[]
}
export interface Project {
  id: string
  path: string
  alias?: string | null
  iconPath?: string | null
  testMonitor?: import('./testMonitor').TestSettings | null
  editorApp?: string | null
  fileManagerApp?: string | null
  sidebarOrder?: string[]
  commands: CommandSpec[]
}
export interface Manifest {
  directory: string
  runner: string | null
  file: string
  scripts: [name: string, body: string, directory?: string][]
}
export const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path
export const appTargets = ['editorApp', 'fileManagerApp'] as const
type AppTarget = (typeof appTargets)[number]
/** An installed editor. The backend lists the default first. */
export interface InstalledEditor {
  name: string
  path: string
}
export function appName(
  project: Pick<Project, AppTarget>,
  target: AppTarget,
  windows: boolean,
  editors: InstalledEditor[] = [],
) {
  const path = project[target]
  if (path) {
    const known = target === 'editorApp' && editors.find((editor) => editor.path === path)
    return known ? known.name : basename(path).replace(/\.(app|exe)$/i, '')
  }
  if (target === 'fileManagerApp') return windows ? 'Explorer' : 'Finder'
  return editors[0]?.name ?? (windows ? 'Editor' : 'VS Code')
}
export const title = (p: Project) => p.alias || basename(p.path)
export const newCommand = (): CommandSpec => ({
  id: crypto.randomUUID(),
  name: '',
  script: '',
  directory: '',
  autoStart: false,
  autoRestart: false,
  notifications: 'Important',
  patterns: [],
})
export function quote(name: string, windows: boolean) {
  if (/^[a-z0-9._:/-]+$/i.test(name)) return name
  return "'" + name.replaceAll("'", windows ? "''" : "'\\''") + "'"
}
export function imported(
  m: Manifest,
  [key, body, directory = m.directory]: Manifest['scripts'][number],
  windows: boolean,
) {
  const script = m.runner ? m.runner + ' run ' + quote(key, windows) : body
  return {
    ...newCommand(),
    name: m.runner ? script + (m.directory ? ' · ' + m.directory : '') : key,
    script,
    directory,
  }
}

// Compare the command that will run, even when different sources give it different names.
export function commandKey(root: string, command: CommandSpec) {
  const normalize = (dir: string) =>
    dir.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '')
  const dir = normalize(command.directory)
  const base = normalize(root)
  const script = command.script
    .trim()
    .replace(/^npm run-script /, 'npm run ')
    .replace(/^npm run (start|stop|restart|test)$/, 'npm $1')
    .replace(/^(bun|yarn|pnpm) run /, '$1 ')
    .replace(/^composer run(?:-script)? /, 'composer ')
  return JSON.stringify([
    dir === base || dir === '.'
      ? ''
      : dir.startsWith(base + '/')
        ? dir.slice(base.length + 1)
        : dir,
    script,
  ])
}
export interface Change {
  path: string
  original?: string
  status: string
  staged: boolean
  key: string
}
export function parseStatus(data: string) {
  const [head, ...parts] = data.split('\0')
  const files: Change[] = []
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i]
    if (!item) continue
    const pair = item.slice(0, 2),
      path = item.slice(3)
    const original = /[RC]/.test(pair) ? parts[++i] : undefined
    function push(status: string, staged: boolean) {
      files.push({
        path,
        original: /[RC]/.test(status) ? original : undefined,
        status,
        staged,
        key: (staged ? '+' : '-') + path,
      })
    }
    if (['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(pair)) {
      push('!', false)
      continue
    }
    if (![' ', '?'].includes(pair[0])) push(pair[0], true)
    if (pair[1] !== ' ') push(pair[1] === '?' ? 'U' : pair[1], false)
  }
  const branch = head
    .slice(3)
    .split('...')[0]
    .replace(/^No commits yet on /, '')
  const ahead = Number(head.match(/\[ahead (\d+)/)?.[1] ?? 0)
  const unborn = head.startsWith('## No commits yet on ')
  return { branch: branch === 'HEAD (no branch)' ? 'Detached HEAD' : branch, files, ahead, unborn }
}

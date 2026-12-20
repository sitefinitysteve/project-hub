export interface CommandSpec {
  id: string
  name: string
  script: string
  directory: string
  autoStart: boolean
  autoRestart: boolean
  notifications: 'All' | 'Important' | 'None'
  patterns: string[]
}
export interface Project {
  id: string
  path: string
  alias?: string | null
  iconPath?: string | null
  commands: CommandSpec[]
}
export interface Manifest {
  directory: string
  runner: string
  file: string
  scripts: [string, string][]
}
export const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path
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
export function imported(m: Manifest, key: string, windows: boolean) {
  const script = m.runner + ' run ' + quote(key, windows)
  return {
    ...newCommand(),
    name: script + (m.directory ? ' · ' + m.directory : ''),
    script,
    directory: m.directory,
  }
}
export function alreadySaved(p: Project, m: Manifest, key: string, windows: boolean) {
  const argument = quote(key, windows)
  const choices = [m.runner + ' run ' + argument]
  if (m.runner !== 'npm' || ['start', 'stop', 'restart', 'test'].includes(key))
    choices.push(m.runner + ' ' + argument)
  if (['npm', 'composer'].includes(m.runner)) choices.push(m.runner + ' run-script ' + argument)
  const normalize = (dir: string) =>
    dir.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '')
  return p.commands.some(
    (c) =>
      choices.includes(c.script.trim()) &&
      [m.directory, normalize(p.path + '/' + m.directory)].includes(normalize(c.directory)),
  )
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
  return { branch: head.slice(3).split('...')[0], files }
}

import type { IBuffer } from '@xterm/xterm'
import type { CommandSpec } from './model'

export function serviceError(command: CommandSpec) {
  if (command.serviceUrl) {
    try {
      const url = new URL(command.serviceUrl)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        return 'Use an HTTP or HTTPS URL without credentials.'
    } catch {
      return 'Enter a valid service URL.'
    }
  }
  if (command.healthPath && (!command.serviceUrl || !/^\/(?!\/)[^?#]*$/.test(command.healthPath)))
    return 'Health checks need a service URL and a path like /health.'
  return ''
}

// Validate the entire graph before starting even the first prerequisite.
export function dependencyError(command: CommandSpec, commands: CommandSpec[]) {
  const visiting = new Set<string>()
  const done = new Set<string>()
  function visit(c: CommandSpec): string {
    if (visiting.has(c.id)) return 'Circular dependency involving ' + c.name
    if (done.has(c.id)) return ''
    visiting.add(c.id)
    for (const id of c.dependencies ?? []) {
      const dep = commands.find((item) => item.id === id)
      if (!dep) return 'Missing dependency for ' + c.name
      const error = visit(dep)
      if (error) return error
    }
    visiting.delete(c.id)
    done.add(c.id)
    return ''
  }
  return visit(command)
}

// xterm has already parsed escape sequences. Rejoin soft wraps, preserving real newlines.
export function terminalTail(buffer: Pick<IBuffer, 'length' | 'getLine'>, limit: number) {
  const lines: string[] = []
  let wrapped = ''
  for (let i = buffer.length - 1; i >= 0 && lines.length < limit; i--) {
    const line = buffer.getLine(i)
    if (!line) continue
    const text = line.translateToString(!wrapped) + wrapped
    if (line.isWrapped && i > 0) {
      wrapped = text
      continue
    }
    wrapped = ''
    if (lines.length || text) lines.push(text)
  }
  return lines.reverse().join('\n')
}

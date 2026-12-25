import { makeObservable, observable, reaction, runInAction } from 'mobx'
import type { Terminal, FitAddon } from './terminal'
import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window'
import type { CommandSpec, Project } from './model'
import { title } from './model'
import { dependencyError, serviceError, terminalTail } from './services'

type Message =
  | { event: 'output' | 'warning'; data: string }
  | { event: 'exit'; data: number }
  | { event: 'changed' }
type Phase =
  | 'Ready'
  | 'Waiting'
  | 'Starting'
  | 'Running'
  | 'Stopping'
  | 'Restarting'
  | 'Stopped'
  | 'Exited'
  | 'Failed'
function decodeBase64(data: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export class Session {
  phase: Phase = 'Ready'
  reason = ''
  term?: Terminal
  exitCode: number | null = null
  private healthTimer?: number
  private healthy = false
  private matched = false
  private generation = 0
  get ready() {
    return (
      this.phase === 'Running' &&
      (!this.command.readyText || this.matched) &&
      (!this.command.healthPath || this.healthy)
    )
  }
  get readiness() {
    if (this.phase !== 'Running') return ''
    if (this.command.readyText && !this.matched) return 'Waiting for output'
    if (this.command.healthPath && !this.healthy) return 'Health check pending'
    return this.command.readyText || this.command.healthPath ? 'Ready' : ''
  }
  logs(limit = 100) {
    return this.term ? terminalTail(this.term.buffer.active, limit) : ''
  }
  private async probe(term: Terminal) {
    const { serviceUrl: service, healthPath: path } = this.command
    if (!path || !service) return
    const healthy = await invoke<boolean>('health_check', { service, path }).catch(() => false)
    if (term !== this.term || this.phase !== 'Running') return
    this.healthy = healthy
    this.healthTimer = window.setTimeout(() => void this.probe(term), healthy ? 5000 : 2000)
  }
  async waitReady(seconds: number, cancelled = () => false) {
    const state = () =>
      cancelled()
        ? 'cancelled'
        : this.ready
          ? 'ready'
          : !this.active || (this.phase === 'Stopping' && !this.restartRequested)
            ? 'stopped'
            : 'pending'
    if (state() === 'pending')
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          unwatch()
          resolve()
        }
        const timer = window.setTimeout(finish, seconds * 1000)
        const unwatch = reaction(state, (result) => {
          if (result !== 'pending') finish()
        })
      })
    if (state() !== 'ready')
      throw new Error(
        this.command.name +
          (state() === 'pending' ? ' timed out waiting for readiness' : ' is not running'),
      )
  }
  private fit?: FitAddon
  private fitFrame?: number
  private writeSeq = 0
  private lastCols = 0
  private lastRows = 0
  private retry?: number
  private watch?: number
  private restartRequested = false
  private failures = 0
  private started = 0
  private observer?: ResizeObserver
  private host?: HTMLElement
  get resumeAfterUpdate() {
    return this.active && (this.phase !== 'Stopping' || this.restartRequested)
  }
  get active() {
    return ['Waiting', 'Starting', 'Running', 'Stopping', 'Restarting'].includes(this.phase)
  }
  constructor(
    public project: Project,
    public command: CommandSpec,
    private report: (msg: string) => void,
  ) {
    makeObservable<this, 'healthy' | 'matched' | 'generation' | 'restartRequested'>(this, {
      phase: observable,
      reason: observable,
      exitCode: observable,
      term: observable.ref,
      healthy: observable,
      matched: observable,
      generation: observable,
      restartRequested: observable,
    })
  }
  private notify(text: string, important = false) {
    const level = this.command.notifications
    if (level === 'None' || (!important && level === 'Important')) return
    this.report(title(this.project) + ' · ' + this.command.name + ' · ' + text)
    if (!document.hasFocus())
      void getCurrentWindow().requestUserAttention(UserAttentionType.Informational)
  }
  attach(host?: HTMLElement) {
    this.observer?.disconnect()
    if (this.fitFrame !== undefined) {
      cancelAnimationFrame(this.fitFrame)
      this.fitFrame = undefined
    }
    this.host = host
    if (!host || !this.term) return
    host.replaceChildren()
    if (this.term.element) host.append(this.term.element)
    else this.term.open(host)
    const scheduleFit = () => {
      if (this.fitFrame !== undefined) return
      this.fitFrame = requestAnimationFrame(() => {
        this.fitFrame = undefined
        if (this.host && !this.host.hidden) this.fit?.fit()
      })
    }
    this.observer = new ResizeObserver(scheduleFit)
    this.observer.observe(host)
    if (!host.hidden) this.fit?.fit()
  }
  dispose() {
    runInAction(() => {
      this.generation++
      this.term?.dispose()
      this.term = undefined
    })
    if (this.fitFrame !== undefined) {
      cancelAnimationFrame(this.fitFrame)
      this.fitFrame = undefined
    }
    clearTimeout(this.healthTimer)
    clearTimeout(this.watch)
    clearTimeout(this.retry)
    this.observer?.disconnect()
  }
  get clearable() {
    return !!this.term || (!this.active && this.phase !== 'Ready')
  }
  // A live terminal keeps its process. A finished one goes back to the ready state.
  clear() {
    if (this.active) {
      this.term?.clear()
      return
    }
    this.dispose()
    this.phase = 'Ready'
    this.reason = ''
    this.exitCode = null
  }
  async start() {
    if (this.active) return
    this.dispose()
    this.reason = ''
    this.exitCode = null
    this.matched = this.healthy = false
    const generation = this.generation
    const cancelled = () => this.generation !== generation
    let terminal: typeof import('./terminal')
    try {
      const error =
        serviceError(this.command) || dependencyError(this.command, this.project.commands)
      if (error) throw new Error(error)
      for (const dependency of this.command.dependencies ?? []) {
        const other = sessions.get(dependency)
        if (!other || other.project.id !== this.project.id) throw new Error('Missing dependency')
        this.phase = 'Waiting'
        this.reason = 'Waiting for ' + other.command.name
        if (!other.active) void other.start()
        await other.waitReady(60, cancelled)
        if (cancelled()) return
      }
      this.reason = ''
      this.phase = 'Starting'
      terminal = await import('./terminal')
      if (cancelled()) return
    } catch (e) {
      if (cancelled()) return
      this.phase = 'Failed'
      this.reason = String(e)
      this.notify(this.reason, true)
      return
    }
    this.started = Date.now()
    const id = this.command.id
    const term = new terminal.Terminal({
      scrollback: 4000,
      cols: 96,
      rows: 28,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: 'Menlo, Consolas, monospace',
      cursorBlink: true,
      theme: {
        background: '#121417',
        foreground: '#dce1e7',
        cursor: '#5ee3bc',
        selectionBackground: '#2d5149',
      },
    })
    this.term = term
    const fit = (this.fit = new terminal.FitAddon())
    term.loadAddon(fit)
    term.onData((data) => {
      if (this.phase === 'Running') void invoke('input', { id, data }).catch(this.report)
    })
    term.onResize(({ cols, rows }) => {
      if (this.phase === 'Running' && (cols !== this.lastCols || rows !== this.lastRows)) {
        this.lastCols = cols
        this.lastRows = rows
        void invoke('resize', { id, cols, rows })
      }
    })
    term.onBell(() => this.notify('Terminal bell'))
    term.parser.registerOscHandler(9, (msg) => {
      this.notify(msg.slice(0, 160))
      return true
    })
    this.attach(this.host)
    const channel = new Channel<Message>()
    channel.onmessage = (msg) => {
      if (this.term !== term) return
      switch (msg.event) {
        case 'output': {
          const seq = ++this.writeSeq
          term.write(
            decodeBase64(msg.data),
            this.command.readyText && !this.matched
              ? () => {
                  if (
                    seq === this.writeSeq &&
                    this.term === term &&
                    this.command.readyText &&
                    !this.matched &&
                    this.logs(500).includes(this.command.readyText)
                  )
                    runInAction(() => {
                      this.matched = true
                    })
                }
              : undefined,
          )
          break
        }
        case 'warning':
          this.notify(msg.data, true)
          break
        case 'changed':
          clearTimeout(this.watch)
          this.watch = window.setTimeout(() => {
            if (this.phase === 'Running') {
              this.notify('Restarting after a file change')
              this.stop(true)
            }
          }, 450)
          break
        case 'exit':
          this.exited(msg.data)
          break
      }
    }
    try {
      await invoke('start', {
        command: this.command,
        folder: this.project.path,
        cols: term.cols,
        rows: term.rows,
        channel,
      })
      if (term !== this.term) return
      if (this.phase === 'Starting') {
        runInAction(() => {
          this.phase = 'Running'
        })
        void this.probe(term)
        this.lastCols = term.cols
        this.lastRows = term.rows
        void invoke('resize', { id, cols: term.cols, rows: term.rows })
      } else if (this.phase === 'Stopping') await invoke('stop', { id })
    } catch (e) {
      this.phase = 'Failed'
      this.reason = String(e)
      term.writeln(this.reason)
      this.notify(this.reason, true)
    }
  }
  private exited(code: number) {
    clearTimeout(this.healthTimer)
    this.exitCode = code
    clearTimeout(this.watch)
    if (this.phase === 'Stopping') {
      this.phase = 'Stopped'
      if (this.restartRequested) {
        this.restartRequested = false
        void this.start()
      }
      return
    }
    this.phase = code ? 'Failed' : 'Exited'
    this.reason = 'Code ' + code
    this.notify('Exited with code ' + code, !!code)
    if (!this.command.autoRestart) return
    this.failures = Date.now() - this.started > 15000 ? 0 : Math.min(this.failures + 1, 5)
    this.phase = 'Restarting'
    this.retry = window.setTimeout(
      () => {
        this.phase = 'Stopped'
        void this.start()
      },
      Math.min(30, 2 ** this.failures) * 1000,
    )
  }
  stop(restart = false) {
    clearTimeout(this.healthTimer)
    if (this.phase === 'Waiting' || (this.phase === 'Starting' && !this.term)) {
      this.generation++
      this.phase = 'Stopped'
      this.reason = ''
    }
    clearTimeout(this.watch)
    clearTimeout(this.retry)
    this.failures = 0
    if (this.phase === 'Restarting') this.phase = 'Stopped'
    if (!this.active) {
      if (restart) void this.start()
      return
    }
    this.restartRequested = restart
    if (this.phase === 'Stopping') return
    this.phase = 'Stopping'
    void invoke('stop', { id: this.command.id }).catch(this.report)
  }
}
export const sessions = observable.map<string, Session>(undefined, { deep: false })

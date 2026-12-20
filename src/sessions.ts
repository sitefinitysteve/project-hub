import { reactive, markRaw } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window'
import '@xterm/xterm/css/xterm.css'
import type { CommandSpec, Project } from './model'
import { title } from './model'

type Message =
  | { event: 'output' | 'warning'; data: string }
  | { event: 'exit'; data: number }
  | { event: 'changed' }
type Phase =
  'Ready' | 'Starting' | 'Running' | 'Stopping' | 'Restarting' | 'Stopped' | 'Exited' | 'Failed'
export class Session {
  phase: Phase = 'Ready'
  reason = ''
  term?: Terminal
  private fit?: FitAddon
  private retry?: number
  private watch?: number
  private restartRequested = false
  private failures = 0
  private started = 0
  private observer?: ResizeObserver
  private host?: HTMLElement
  get active() {
    return ['Starting', 'Running', 'Stopping', 'Restarting'].includes(this.phase)
  }
  constructor(
    public project: Project,
    public command: CommandSpec,
    private report: (msg: string) => void,
  ) {}
  private notify(text: string, important = false) {
    const level = this.command.notifications
    if (level === 'None' || (!important && level === 'Important')) return
    this.report(title(this.project) + ' · ' + this.command.name + ' · ' + text)
    if (!document.hasFocus())
      void getCurrentWindow().requestUserAttention(UserAttentionType.Informational)
  }
  attach(host?: HTMLElement) {
    this.observer?.disconnect()
    this.host = host
    if (!host || !this.term) return
    host.replaceChildren()
    if (this.term.element) host.append(this.term.element)
    else this.term.open(host)
    this.observer = markRaw(new ResizeObserver(() => this.fit?.fit()))
    this.observer.observe(host)
    this.fit?.fit()
    this.term.focus()
  }
  dispose() {
    clearTimeout(this.watch)
    clearTimeout(this.retry)
    this.observer?.disconnect()
    this.term?.dispose()
    this.term = undefined
  }
  async start() {
    if (this.active) return
    this.dispose()
    this.reason = ''
    this.phase = 'Starting'
    this.started = Date.now()
    const id = this.command.id
    const term = markRaw(
      new Terminal({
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
      }),
    )
    this.term = term
    const fit = (this.fit = markRaw(new FitAddon()))
    term.loadAddon(fit)
    term.onData((data) => {
      if (this.phase === 'Running') void invoke('input', { id, data }).catch(this.report)
    })
    term.onResize(({ cols, rows }) => {
      if (this.phase === 'Running') void invoke('resize', { id, cols, rows })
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
        case 'output':
          term.write(Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0)))
          break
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
        this.phase = 'Running'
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
    clearTimeout(this.watch)
    clearTimeout(this.retry)
    this.failures = 0
    if (this.phase === 'Restarting') this.phase = 'Stopped'
    if (!this.active) {
      if (restart) void this.start()
      return
    }
    this.restartRequested = restart
    this.phase = 'Stopping'
    void invoke('stop', { id: this.command.id }).catch(this.report)
  }
}
export const sessions = reactive(new Map<string, Session>())

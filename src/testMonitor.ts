import { Channel, invoke } from '@tauri-apps/api/core'
import { comparer, observable, reaction } from 'mobx'
import { title, type Project } from './model'

export type TestSettings = {
  path: string
  onlyActive: boolean
  notifications: 'off' | 'failures' | 'all'
  markers?: { start: string; passed: string; failed: string }
}

export type TestRun = {
  project: string
  run: number
  modified: number
  phase: 'waiting' | 'running' | 'passed' | 'failed' | 'incomplete' | 'error'
  suite: string
  passed: number | null
  failed: number | null
  duration: string | null
  blocked: boolean
  output: string
}

export function createTestMonitor(projects: () => Project[], report: (error: unknown) => void) {
  const runs = observable.map<string, TestRun>(undefined, { deep: false })
  const overrides = observable.map<string, boolean>()
  const dialog = observable({ id: '', settings: false })
  function open(project: Project, settings = false) {
    dialog.settings = settings
    dialog.id = project.id
  }
  function visible(project: Project) {
    const run = runs.get(project.id)
    if (!project.testMonitor || !run) return false
    return (
      overrides.get(project.id) ??
      (!project.testMonitor.onlyActive || ['running', 'failed', 'error'].includes(run.phase))
    )
  }
  function setVisible(id: string, value: boolean) {
    overrides.set(id, value)
    const result = runs.get(id)
    if (!result) return
    try {
      const key = 'hiddenTestRun:' + id
      if (value) localStorage.removeItem(key)
      else localStorage.setItem(key, String(result.modified))
    } catch (e) {
      report(e)
    }
  }
  function start() {
    let current: Channel<TestRun> | undefined
    const stop = reaction(
      () =>
        projects()
          .filter((p) => p.testMonitor)
          .map((p) => ({
            id: p.id,
            root: p.path,
            name: title(p),
            settings: p.testMonitor!,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      (sources, previous) => {
        if (!sources.length && !current) return
        for (const id of runs.keys()) {
          const next = sources.find((p) => p.id === id)
          const old = previous?.find((p) => p.id === id)
          if (next?.settings.onlyActive !== old?.settings.onlyActive) overrides.delete(id)
          if (!next || next.root !== old?.root || next.settings.path !== old?.settings.path) {
            runs.delete(id)
            overrides.delete(id)
          }
        }
        const channel = new Channel<TestRun>()
        current = channel
        channel.onmessage = (result) => {
          if (channel !== current) return
          const id = result.project
          const prior = runs.get(id)
          if (!prior || prior.run !== result.run) {
            overrides.delete(id)
            try {
              if (
                result.modified &&
                localStorage.getItem('hiddenTestRun:' + id) === String(result.modified)
              )
                overrides.set(id, false)
            } catch (e) {
              report(e)
            }
          }
          runs.set(id, result)
          if (overrides.get(id) === false) setVisible(id, false)
        }
        void invoke('watch_tests', { projects: sources, channel }).catch(report)
      },
      { fireImmediately: true, equals: comparer.structural },
    )
    return () => {
      stop()
      current = undefined
    }
  }
  return { runs, start, visible, setVisible, open, dialog }
}

export type TestMonitor = ReturnType<typeof createTestMonitor>

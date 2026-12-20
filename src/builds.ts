import { Channel, invoke } from '@tauri-apps/api/core'
import { observable, reaction } from 'mobx'
import type { Project } from './model'

export interface BuildOutput {
  path: string
  kind: 'artifacts' | 'combined' | 'intermediate' | 'unverified'
  inProject: boolean
  bytes: number
  blocked: string | null
}
export interface LocalFolder {
  missingLockfile?: boolean
  hasLinks?: boolean
  revision: string
  path: string
  kind: 'node' | 'composer' | 'python' | 'next'
  bytes: number
  blocked: string | null
}
export interface Usage {
  includedInTotal: boolean
  folders: LocalFolder[]
  project: string
  projectBytes: number | null
  partial: boolean
  live: boolean
  outputs: BuildOutput[]
}

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })

export function displayBytes(bytes: number) {
  if (bytes < 1000) return bytes + ' B'
  const unit = Math.min(4, Math.floor(Math.log10(bytes) / 3))
  return format.format(bytes / 1000 ** unit) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]
}
export function sidebarSizeLabel(usage?: Usage) {
  if (!usage) return 'Scanning…'
  if (usage.projectBytes === null) return 'Unavailable'
  return (usage.partial ? '≥ ' : '') + displayBytes(usage.projectBytes)
}

export function allProjectsSize(projects: Project[], usage: ReadonlyMap<string, Usage>) {
  let total = 0
  let partial = false
  let measured = false
  for (const project of projects) {
    const data = usage.get(project.id)
    if (!data) return 'Scanning…'
    if (!data.includedInTotal) continue
    if (data.projectBytes === null) {
      partial = true
      continue
    }
    measured = true
    total += data.projectBytes
    partial ||= data.partial
  }
  return measured ? (partial ? '≥ ' : '') + displayBytes(total) : 'Unavailable'
}

export function cleanupPlan(usage: Usage) {
  const targets = usage.outputs.filter(
    (o) =>
      o.inProject && (o.kind === 'artifacts' || o.kind === 'combined') && !o.blocked && o.bytes > 0,
  )
  return {
    paths: targets.map((o) => o.path),
    size: displayBytes(targets.reduce((bytes, o) => bytes + o.bytes, 0)),
  }
}

const order = { artifacts: 0, combined: 1, intermediate: 2, unverified: 3 }
export function outputGroups(usage: Usage) {
  const groups = [
    { name: 'Rust builds in this project', outputs: usage.outputs.filter((o) => o.inProject) },
    {
      name: 'External Rust builds · excluded from project size',
      outputs: usage.outputs.filter((o) => !o.inProject),
    },
  ]
  for (const group of groups) group.outputs.sort((a, b) => order[a.kind] - order[b.kind])
  return [{ name: 'Dependencies and build folders', outputs: usage.folders }, ...groups].filter(
    (g) => g.outputs.length,
  )
}

export function createBuilds(
  getProjects: () => Project[],
  report: (e: unknown) => void,
  onChange: (project: Project) => void,
) {
  const usage = observable.map<string, Usage>(undefined, { deep: false })
  const state = observable({ selectedId: '', refreshing: false })
  const roots = () => getProjects().map((p) => [p.id, p.path])
  let current: Channel<Usage> | undefined
  function refresh() {
    state.refreshing = !!state.selectedId
    const channel = new Channel<Usage>()
    current = channel
    channel.onmessage = (data) => {
      if (channel !== current) return
      if (data.project === state.selectedId) state.refreshing = false
      usage.set(data.project, data)
    }
    const projects = roots().sort(
      ([a], [b]) => Number(b === state.selectedId) - Number(a === state.selectedId),
    )
    const changes = new Channel<string[]>()
    changes.onmessage = (ids) => {
      if (channel !== current || document.hidden) return
      const dirty = new Set(ids)
      for (const project of getProjects()) {
        if (dirty.has(project.id)) onChange(project)
      }
    }
    void invoke('watch_builds', { projects, channel, changes }).catch((error) => {
      if (channel === current) state.refreshing = false
      report(error)
    })
  }

  function watchBuilds() {
    const stop = reaction(
      () => JSON.stringify(roots().sort(([a], [b]) => a.localeCompare(b))),
      () => {
        const active = new Set(getProjects().map((p) => p.id))
        for (const id of usage.keys()) if (!active.has(id)) usage.delete(id)
        refresh()
      },
      { fireImmediately: true },
    )
    const reset = reaction(
      () => state.selectedId,
      () => {
        state.refreshing = false
      },
    )
    return () => {
      current = undefined
      stop()
      reset()
    }
  }
  return { usage, state, refresh, watchBuilds }
}

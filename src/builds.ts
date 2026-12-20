import { Channel, invoke } from '@tauri-apps/api/core'
import { computed, shallowRef, watch, shallowReactive, type Ref } from 'vue'
import type { Project } from './model'

export interface BuildOutput {
  path: string
  kind: 'artifacts' | 'combined' | 'intermediate' | 'unverified'
  inProject: boolean
  bytes: number
  blocked: string | null
}
export interface Usage {
  project: string
  live: boolean
  outputs: BuildOutput[]
}

export function displayBytes(bytes: number) {
  if (bytes < 1000) return bytes + ' B'
  const unit = Math.min(4, Math.floor(Math.log10(bytes) / 3))
  return (
    new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1000 ** unit) +
    ' ' +
    ['B', 'KB', 'MB', 'GB', 'TB'][unit]
  )
}
function sum(outputs: BuildOutput[]) {
  return displayBytes(outputs.reduce((n, o) => n + o.bytes, 0))
}
export function total(usage?: Usage) {
  return sum(usage?.outputs ?? [])
}
export function sidebarSizeLabel(usage?: Usage) {
  const local = usage?.outputs.filter((o) => o.inProject)
  return local?.length ? sum(local) : 'External'
}
const order = { artifacts: 0, combined: 1, intermediate: 2, unverified: 3 }
export function outputGroups(usage: Usage) {
  const groups = [
    { name: 'This project', outputs: usage.outputs.filter((o) => o.inProject) },
    { name: 'Other locations', outputs: usage.outputs.filter((o) => !o.inProject) },
  ]
  for (const group of groups) group.outputs.sort((a, b) => order[a.kind] - order[b.kind])
  return groups.filter((g) => g.outputs.length)
}

export function useBuilds(projects: Ref<Project[]>, report: (e: unknown) => void) {
  const usage = shallowReactive(new Map<string, Usage>())
  const selectedId = shallowRef('')
  const refreshing = shallowRef(false)
  const selected = computed(() => projects.value.find((p) => p.id === selectedId.value))
  const roots = computed(() => projects.value.map((p) => [p.id, p.path]))
  let current: Channel<Usage> | undefined
  function refresh() {
    refreshing.value = !!selectedId.value
    const channel = new Channel<Usage>()
    current = channel
    channel.onmessage = (data) => {
      if (channel !== current) return
      if (data.project === selectedId.value) refreshing.value = false
      if (data.outputs.length) usage.set(data.project, data)
      else {
        usage.delete(data.project)
        if (selectedId.value === data.project) selectedId.value = ''
      }
    }
    void invoke('watch_builds', { projects: roots.value, channel }).catch((error) => {
      if (channel === current) refreshing.value = false
      report(error)
    })
  }
  watch(selectedId, () => {
    refreshing.value = false
  })
  watch(
    () => JSON.stringify([...roots.value].sort(([a], [b]) => a.localeCompare(b))),
    () => {
      usage.clear()
      refresh()
    },
  )
  return { usage, selectedId, selected, refresh, refreshing }
}

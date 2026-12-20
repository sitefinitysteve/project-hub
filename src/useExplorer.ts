import { computed, onMounted, onUnmounted, shallowReactive, shallowRef } from 'vue'
import { Channel, invoke } from '@tauri-apps/api/core'
import { parseStatus, title, type Project } from './model'
import { decorations, openFolders, sortEntries, treeRows, type Listing } from './explorer'

const expansion = new WeakMap<Project, Set<string>>()

export function useExplorer(project: Project) {
  const { id, path } = project
  const expanded = shallowReactive(expansion.get(project) ?? new Set(['']))
  expansion.set(project, expanded)
  const listings = shallowReactive(new Map<string, Listing>())
  const rows = computed(() => treeRows(title(project), expanded, listings))
  const branch = shallowRef('')
  const gitError = shallowRef('')
  const marks = shallowRef(decorations([], ''))
  const selected = shallowRef('')
  const text = shallowRef<string>()
  const readError = shallowRef('')
  let stopped = false
  let listingVersion = 0
  let previewVersion = 0

  async function list() {
    const version = ++listingVersion
    const folders = openFolders(expanded)
    if (!folders.length) return
    try {
      const data = await invoke<Record<string, Listing>>('list_folders', { id, folders })
      if (stopped || version !== listingVersion) return
      for (const [dir, listing] of Object.entries(data)) {
        if ('Ok' in listing) {
          const previous = listings.get(dir)
          const entries = sortEntries(listing.Ok)
          if (
            previous &&
            'Ok' in previous &&
            previous.Ok.length === entries.length &&
            entries.every(
              (entry, i) =>
                entry.name === previous.Ok[i].name && entry.folder === previous.Ok[i].folder,
            )
          )
            continue
        }
        listings.set(dir, listing)
      }
    } catch (e) {
      if (version === listingVersion) listings.set('', { Err: String(e) })
    }
  }

  function toggle(path: string) {
    if (expanded.has(path)) expanded.delete(path)
    else {
      expanded.add(path)
      void list()
    }
  }
  function collapseAll() {
    expanded.clear()
    expanded.add('')
    listings.clear()
    void list()
  }

  // Repeated saves usually change the preview without changing any Git decorations.
  let lastStatus: [string, string] | null = null
  async function status() {
    try {
      const result = await invoke<[string, string] | null>('explorer_status', { path })
      if (stopped) return
      gitError.value = ''
      if (lastStatus?.[0] === result?.[0] && lastStatus?.[1] === result?.[1]) return
      lastStatus = result
      const repo = result && parseStatus(result[1])
      marks.value = decorations(repo?.files ?? [], result?.[0] ?? '')
      branch.value = repo?.branch ?? ''
    } catch (e) {
      lastStatus = null
      gitError.value = String(e)
      branch.value = ''
      marks.value = new Map()
    }
  }

  async function preview(file: string) {
    if (!file) return
    const version = ++previewVersion
    if (selected.value !== file) {
      selected.value = file
      text.value = undefined
      readError.value = ''
    }
    try {
      const source = await invoke<string>('read_text', { id, path: file })
      if (version !== previewVersion) return
      text.value = source
      readError.value = ''
    } catch (e) {
      if (version !== previewVersion) return
      text.value = undefined
      readError.value = String(e)
    }
  }

  function saved(source: string) {
    // A read started before the write must not replace the saved version.
    ++previewVersion
    text.value = source
    readError.value = ''
    void refresh()
  }

  let refreshing = false
  let pending = false
  async function refresh() {
    if (stopped) return
    if (refreshing) {
      pending = true
      return
    }
    refreshing = true
    do {
      pending = false
      await Promise.all([list(), status(), preview(selected.value)])
    } while (pending && !stopped)
    refreshing = false
  }

  const channel = new Channel<void>(() => void refresh())
  let timer: number
  onMounted(() => {
    void invoke('watch_explorer', { id, channel }).catch(() => {
      if (!stopped) {
        clearInterval(timer)
        timer = window.setInterval(refresh, 3000)
      }
    })
    void refresh()
    // Catch missed events and index changes outside the project (e.g. linked worktrees).
    timer = window.setInterval(refresh, 10000)
    window.addEventListener('focus', refresh)
  })
  onUnmounted(() => {
    stopped = true
    clearInterval(timer)
    window.removeEventListener('focus', refresh)
    void invoke('unwatch_explorer', { channelId: channel.id })
  })
  return {
    rows,
    marks,
    branch,
    gitError,
    selected,
    text,
    readError,
    preview,
    saved,
    toggle,
    collapseAll,
    refresh,
  }
}

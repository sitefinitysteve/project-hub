import { observable, computed, runInAction } from 'mobx'
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { parseStatus, title, type Project } from './model'
import { decorations, openFolders, sortEntries, treeRows, type Listing } from './explorer'

const expansion = new WeakMap<Project, Set<string>>()

export function useExplorer(project: Project, enabled = true) {
  const [explorer] = useState(() => createExplorer(project))
  useEffect(() => (enabled ? explorer.start() : undefined), [explorer, enabled])
  return explorer
}
function createExplorer(project: Project) {
  const { id, path } = project
  const expanded = observable.set(expansion.get(project) ?? new Set(['']))
  const listings = observable.map<string, Listing>(undefined, { deep: false })
  const rows = computed(() => treeRows(title(project), expanded, listings))
  const state = observable(
    {
      branch: '',
      prefix: '',
      ignored: new Set<string>(),
      gitError: '',
      marks: decorations([], ''),
      selected: '',
      text: undefined as string | undefined,
      readError: '',
    },
    {},
    { deep: false },
  )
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
      runInAction(() => {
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
      })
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
  type Status = [string, string, string]
  let lastStatus: Status | null = null
  async function status() {
    try {
      const result = await invoke<Status | null>('explorer_status', { path })
      if (stopped) return
      state.gitError = ''
      if (
        lastStatus?.[0] === result?.[0] &&
        lastStatus?.[1] === result?.[1] &&
        lastStatus?.[2] === result?.[2]
      )
        return
      lastStatus = result
      const repo = result && parseStatus(result[1])
      const prefix = result?.[0] ?? ''
      const ignored = new Set(
        (result?.[2] ?? '')
          .split('\0')
          .filter(Boolean)
          .map((p) => p.replace(/\/$/, '')),
      )
      const marks = decorations(repo?.files ?? [], prefix)
      runInAction(() => {
        state.prefix = prefix
        state.ignored = ignored
        state.marks = marks
        state.branch = repo?.branch ?? ''
      })
    } catch (e) {
      lastStatus = null
      runInAction(() => {
        state.gitError = String(e)
        state.branch = ''
        state.ignored = new Set()
        state.marks = new Map()
      })
    }
  }

  async function preview(file: string) {
    const version = ++previewVersion
    if (state.selected !== file) {
      state.selected = file
      state.text = undefined
      state.readError = ''
    }
    if (!file) return
    try {
      const source = await invoke<string>('read_text', { id, path: file })
      if (version !== previewVersion) return
      state.text = source
      state.readError = ''
    } catch (e) {
      if (version !== previewVersion) return
      state.text = undefined
      state.readError = String(e)
    }
  }

  function saved(source: string) {
    // A read started before the write must not replace the saved version.
    ++previewVersion
    runInAction(() => {
      state.text = source
      state.readError = ''
    })
    void runRefresh(false)
  }

  let refreshing = false
  let pending = false
  let pendingPreview = false
  async function runRefresh(includePreview: boolean) {
    if (stopped) return
    if (refreshing) {
      pending = true
      if (includePreview) pendingPreview = true
      return
    }
    refreshing = true
    let withPreview = includePreview
    do {
      pending = false
      pendingPreview = false
      await Promise.all(
        withPreview ? [list(), status(), preview(state.selected)] : [list(), status()],
      )
      withPreview = pendingPreview
    } while (pending && !stopped)
    refreshing = false
  }
  function refresh() {
    return runRefresh(true)
  }

  function start() {
    stopped = false
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      expansion.set(project, new Set(expanded))
      ++previewVersion
      stopped = true
      window.removeEventListener('focus', refresh)
    }
  }
  return { state, start, rows, preview, saved, toggle, collapseAll, refresh }
}

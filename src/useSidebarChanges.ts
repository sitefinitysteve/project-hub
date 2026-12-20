import { invoke } from '@tauri-apps/api/core'
import { observable, reaction, comparer } from 'mobx'
import { parseStatus } from './model'
import { changeSummary, readLineStats, type ChangeSummary } from './gitStats'

export function createSidebarChanges(
  expanded: () => string[],
  reviewing: () => string | undefined,
) {
  const summaries = observable.map<string, ChangeSummary>(undefined, { deep: false })
  let paths = new Set<string>()
  const pending = new Set<string>()
  let scanning = false
  let disposed = false

  function updateSummary(path: string, summary?: ChangeSummary) {
    if (summary?.files && (paths.has(path) || path === reviewing())) summaries.set(path, summary)
    else summaries.delete(path)
  }

  // The open Changes view supplies its own totals. Scan other projects one at a time.
  function needsScan(path: string) {
    return !disposed && paths.has(path) && path !== reviewing()
  }
  async function scan() {
    if (scanning) return
    scanning = true
    try {
      // A save arriving during a scan queues one follow-up for that project.
      for (const path of pending) {
        pending.delete(path)
        if (!needsScan(path)) continue
        try {
          const [root, data] = await invoke<[string, string]>('status', { path })
          if (!needsScan(path)) continue
          const { files } = parseStatus(data)
          const stats = await readLineStats(root, files)
          if (needsScan(path)) updateSummary(path, changeSummary(files, stats))
        } catch {
          if (needsScan(path)) summaries.delete(path)
        }
      }
    } finally {
      scanning = false
    }
  }

  function refreshPath(path: string) {
    if (needsScan(path)) pending.add(path)
    void scan()
  }
  function refresh() {
    for (const path of paths) if (needsScan(path)) pending.add(path)
    void scan()
  }

  function start() {
    disposed = false
    const stop = reaction(
      () => ({ expanded: expanded(), active: reviewing() }),
      ({ expanded, active }, previous) => {
        const next = new Set(expanded)
        for (const path of summaries.keys())
          if (!next.has(path) && path !== active) summaries.delete(path)
        for (const path of next)
          if (path !== active && (!paths.has(path) || path === previous?.active)) pending.add(path)
        paths = next
        void scan()
      },
      { fireImmediately: true, equals: comparer.structural },
    )
    window.addEventListener('focus', refresh)
    return () => {
      stop()
      disposed = true
      pending.clear()
      paths.clear()
      window.removeEventListener('focus', refresh)
    }
  }
  return { summaries, updateSummary, refreshPath, start }
}

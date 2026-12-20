import { invoke } from '@tauri-apps/api/core'
import { observable, reaction, comparer } from 'mobx'
import { parseStatus } from './model'
import { changeSummary, readLineStats, type ChangeSummary } from './gitStats'

const HOVER_DELAY_MS = 75
const PREFETCH_TTL_MS = 30_000

export function createSidebarChanges(
  expanded: () => string[],
  reviewing: () => string | undefined,
) {
  const summaries = observable.map<string, ChangeSummary>(undefined, { deep: false })
  let paths = new Set<string>()
  const pending = new Set<string>()
  const hoverTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const prefetchCache = new Map<string, { summary?: ChangeSummary; at: number }>()
  const prefetchInFlight = new Set<string>()
  let prefetchGeneration = 0
  let scanning = false
  let disposed = false

  function updateSummary(path: string, summary?: ChangeSummary) {
    prefetchCache.delete(path)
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

  function hasFreshPrefetch(path: string) {
    const cached = prefetchCache.get(path)
    if (!cached) return false
    if (Date.now() - cached.at < PREFETCH_TTL_MS) return true
    prefetchCache.delete(path)
    return false
  }

  function cancelPrefetch(path: string) {
    const timer = hoverTimers.get(path)
    if (timer !== undefined) {
      clearTimeout(timer)
      hoverTimers.delete(path)
    }
  }

  function prefetch(path: string) {
    cancelPrefetch(path)
    if (
      disposed ||
      paths.has(path) ||
      path === reviewing() ||
      prefetchInFlight.has(path) ||
      hasFreshPrefetch(path)
    )
      return
    const gen = prefetchGeneration
    prefetchInFlight.add(path)
    void (async () => {
      try {
        const [root, data] = await invoke<[string, string]>('status', { path })
        if (disposed || gen !== prefetchGeneration || path === reviewing()) return
        const { files } = parseStatus(data)
        const stats = await readLineStats(root, files)
        if (disposed || gen !== prefetchGeneration || path === reviewing()) return
        const summary = changeSummary(files, stats)
        if (paths.has(path)) updateSummary(path, summary)
        else prefetchCache.set(path, { summary, at: Date.now() })
      } catch {
        if (!disposed && gen === prefetchGeneration && paths.has(path)) summaries.delete(path)
      } finally {
        prefetchInFlight.delete(path)
      }
    })()
  }

  function schedulePrefetch(path: string) {
    if (
      disposed ||
      paths.has(path) ||
      path === reviewing() ||
      hoverTimers.has(path) ||
      prefetchInFlight.has(path) ||
      hasFreshPrefetch(path)
    )
      return
    hoverTimers.set(
      path,
      setTimeout(() => {
        hoverTimers.delete(path)
        prefetch(path)
      }, HOVER_DELAY_MS),
    )
  }

  function refreshPath(path: string) {
    prefetchCache.delete(path)
    if (needsScan(path)) pending.add(path)
    void scan()
  }
  function refresh() {
    prefetchGeneration++
    prefetchCache.clear()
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
        for (const path of next) {
          if (path === active) continue
          if (!paths.has(path) || path === previous?.active) {
            cancelPrefetch(path)
            if (hasFreshPrefetch(path)) {
              const cached = prefetchCache.get(path)!
              prefetchCache.delete(path)
              if (cached.summary?.files) summaries.set(path, cached.summary)
              else summaries.delete(path)
            } else if (!prefetchInFlight.has(path)) {
              pending.add(path)
            }
          }
        }
        paths = next
        void scan()
      },
      { fireImmediately: true, equals: comparer.structural },
    )
    window.addEventListener('focus', refresh)
    return () => {
      stop()
      disposed = true
      prefetchGeneration++
      for (const timer of hoverTimers.values()) clearTimeout(timer)
      hoverTimers.clear()
      prefetchCache.clear()
      prefetchInFlight.clear()
      pending.clear()
      paths.clear()
      window.removeEventListener('focus', refresh)
    }
  }
  return {
    summaries,
    updateSummary,
    refreshPath,
    prefetch,
    schedulePrefetch,
    cancelPrefetch,
    start,
  }
}

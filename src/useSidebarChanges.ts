import { invoke } from '@tauri-apps/api/core'
import { computed, onScopeDispose, shallowReactive, watch } from 'vue'
import { parseStatus } from './model'
import { changeSummary, readLineStats, type ChangeSummary } from './gitStats'

export function useSidebarChanges(expanded: () => string[], reviewing: () => string | undefined) {
  const summaries = shallowReactive(new Map<string, ChangeSummary>())
  const paths = computed(() => new Set(expanded()))
  const pending = new Set<string>()
  let scanning = false
  let disposed = false

  function updateSummary(path: string, summary?: ChangeSummary) {
    if (summary?.files && (paths.value.has(path) || path === reviewing()))
      summaries.set(path, summary)
    else summaries.delete(path)
  }

  // The open Changes view supplies its own totals. Scan other projects one at a time.
  function needsScan(path: string) {
    return !disposed && paths.value.has(path) && path !== reviewing()
  }
  async function scan() {
    if (scanning) return
    scanning = true
    try {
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
    for (const path of paths.value) if (needsScan(path)) pending.add(path)
    void scan()
  }
  watch(
    [paths, reviewing],
    ([next, active], [previous, priorActive]) => {
      for (const path of summaries.keys())
        if (!next.has(path) && path !== active) summaries.delete(path)
      for (const path of next) {
        if (path !== active && (!previous?.has(path) || path === priorActive)) pending.add(path)
      }
      void scan()
    },
    { immediate: true },
  )

  const timer = window.setInterval(() => {
    if (document.hasFocus()) refresh()
  }, 15000)
  window.addEventListener('focus', refresh)
  onScopeDispose(() => {
    disposed = true
    pending.clear()
    window.clearInterval(timer)
    window.removeEventListener('focus', refresh)
  })
  return { summaries, updateSummary, refreshPath }
}

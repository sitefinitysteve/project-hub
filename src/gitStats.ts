import { invoke } from '@tauri-apps/api/core'
import type { Change } from './model'

export interface Lines {
  added: number
  removed: number
  partial?: boolean
  version?: string
}
export type Stats = Record<string, Lines | null>

export function changedFileCount(files: Change[]) {
  return new Set(files.map((f) => f.path)).size
}

export function summarize(files: Change[], stats: Stats | undefined): Lines | undefined {
  if (!stats) return
  const total = { added: 0, removed: 0, partial: false }
  for (const file of files) {
    const count = stats[file.key]
    if (file.status === '!' || count === undefined) total.partial = true
    else if (count) {
      total.added += count.added
      total.removed += count.removed
    }
  }
  return total
}

export interface ChangeSummary {
  files: number
  lines?: Lines
}

export function changeSummary(files: Change[], stats?: Stats): ChangeSummary {
  return {
    files: changedFileCount(files),
    lines: summarize(files, stats),
  }
}

export async function readLineStats(root: string, files: Change[], versions = false) {
  if (!files.length) return
  return invoke<Stats>('line_stats', {
    root,
    ...(versions && { versions }),
    staged: files.some((f) => f.staged),
    working: files.some((f) => !f.staged && f.status !== 'U' && f.status !== '!'),
    newFiles: files.filter((f) => f.status === 'U').map((f) => f.path),
  }).catch(() => undefined)
}

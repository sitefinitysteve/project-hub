import type { Change } from './model'

interface Entry {
  name: string
  folder: boolean
}
export type Listing = { Ok: Entry[] } | { Err: string }

export interface TreeRow extends Entry {
  path: string
  depth: number
  expanded?: boolean
  message?: string
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export function sortEntries(entries: Entry[]) {
  return entries.sort(
    (a, b) => Number(b.folder) - Number(a.folder) || collator.compare(a.name, b.name),
  )
}

export function parent(path: string) {
  return path.substring(0, path.lastIndexOf('/'))
}

export function openFolders(expanded: Set<string>) {
  return [...expanded].filter((path) => {
    while (path) {
      path = parent(path)
      if (!expanded.has(path)) return false
    }
    return true
  })
}

export function treeRows(name: string, expanded: Set<string>, listings: Map<string, Listing>) {
  const rows: TreeRow[] = []
  function visit(entry: Entry, path: string, depth: number) {
    const row: TreeRow = { ...entry, path, depth }
    rows.push(row)
    if (!entry.folder) return
    row.expanded = expanded.has(path)
    if (!row.expanded) return
    const listing = listings.get(path)
    if (!listing) row.message = 'Loading…'
    else if ('Err' in listing) row.message = listing.Err
    else if (!listing.Ok.length) row.message = 'Empty folder'
    else
      for (const child of listing.Ok)
        visit(child, path ? path + '/' + child.name : child.name, depth + 1)
  }
  visit({ name, folder: true }, '', 0)
  return rows
}

export const labels: Record<string, string> = {
  '!': 'Conflict',
  D: 'Deleted',
  M: 'Modified',
  T: 'Type changed',
  R: 'Renamed',
  C: 'Copied',
  A: 'Added',
  U: 'Untracked',
}
export interface Decoration {
  status: string
  details: string[]
}
export function decorations(files: Change[], prefix: string) {
  const result = new Map<string, Decoration>()
  // One dot per folder, with conflicts and edits taking priority over new files.
  const priority = ['!', 'M', 'T', 'D', 'R', 'C', 'A', 'U']
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue
    const path = file.path.slice(prefix.length).replace(/\/$/, '')
    const { status, staged } = file
    const details = result.get(path)?.details ?? []
    details.push((staged ? 'Staged' : 'Working tree') + ' · ' + (labels[status] ?? status))
    result.set(path, { status, details })
    for (let dir = parent(path); dir; dir = parent(dir)) {
      const previous = result.get(dir)
      if (!previous || priority.indexOf(status) < priority.indexOf(previous.status))
        result.set(dir, { status, details: ['Contains changes'] })
    }
  }
  return result
}

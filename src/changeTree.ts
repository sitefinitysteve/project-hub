import { decorations, parent, sortEntries, treeRows, type Listing } from './explorer'
import type { Change } from './model'

export function fileRow(file: Change, depth = 0) {
  return { key: file.key, file, depth, folder: false as const }
}

// Build Explorer listings from Git paths, including files that no longer exist on disk.
export function changeTree(files: Change[], collapsed: ReadonlySet<string>) {
  const folders = new Map<string, { name: string; folder: boolean }[]>([['', []]])
  const counts = new Map<string, number>()
  const changes = new Map<string, Change>()
  for (const file of files) {
    const path = file.path.replace(/\/$/, '')
    changes.set(path, file)
    for (let dir = parent(path); dir; dir = parent(dir)) {
      counts.set(dir, (counts.get(dir) ?? 0) + 1)
      if (!folders.has(dir)) folders.set(dir, [])
    }
  }
  function add(path: string, folder: boolean) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    folders.get(parent(path))!.push({ name, folder })
  }
  for (const dir of folders.keys()) if (dir) add(dir, true)
  for (const path of changes.keys()) add(path, false)

  const expanded = new Set<string>()
  const listings = new Map<string, Listing>()
  for (const [dir, entries] of folders) {
    if (collapsed.has(dir)) continue
    expanded.add(dir)
    listings.set(dir, { Ok: sortEntries(entries) })
  }
  const marks = decorations(files, '')
  return treeRows('', expanded, listings)
    .slice(1)
    .map((row) => {
      const depth = row.depth - 1
      if (!row.folder) return fileRow(changes.get(row.path)!, depth)
      return {
        ...row,
        folder: true as const,
        key: 'folder:' + row.path,
        depth,
        count: counts.get(row.path),
        status: marks.get(row.path)?.status,
      }
    })
}

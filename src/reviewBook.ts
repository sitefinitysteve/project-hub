import { observable } from 'mobx'
import type { Change, Project } from './model'
import type { Stats } from './gitStats'

export type ReviewNote = {
  key: string
  version: string
  side: 'additions' | 'deletions'
  lineNumber: number
  text: string
  outdated?: boolean
}

export function noteId(note: ReviewNote) {
  return JSON.stringify([note.key, note.version, note.side, note.lineNumber])
}

export function location(note: ReviewNote) {
  const version = note.key.startsWith('+') ? 'Staged' : 'Working tree'
  const side = note.side === 'deletions' ? 'old' : 'new'
  return `${note.key.slice(1)}:${note.lineNumber} (${version}, ${side}${note.outdated ? ', earlier diff' : ''})`
}

// Git includes the before/after object IDs even when the context length changes.
export function patchVersion(text: string) {
  return text.match(/^index (.+)$/m)?.[1] ?? text.split('\n@@ ', 1)[0].slice(0, 1024)
}

function revision(file: Change, stats?: Stats) {
  const lines = stats?.[file.key]
  return JSON.stringify([file.status, file.original, lines?.version, lines?.added, lines?.removed])
}

export class ReviewBook {
  readonly reviewed = observable.map<string, { revision: string; patch: string }>()
  readonly notes = observable.map<string, ReviewNote>()
  readonly dialog = observable<{ value: ReviewNote | 'summary' | undefined }>({ value: undefined })

  toggle(file: Change, text: string, stats?: Stats) {
    if (!this.reviewed.delete(file.key))
      this.reviewed.set(file.key, { revision: revision(file, stats), patch: patchVersion(text) })
  }

  reconcile(files: Change[], stats?: Stats) {
    if (!this.reviewed.size && !this.notes.size) return
    const current = new Map(files.map((file) => [file.key, file]))
    for (const note of this.notes.values()) {
      if (!current.has(note.key)) note.outdated = true
    }
    for (const [key, mark] of this.reviewed) {
      const file = current.get(key)
      if (!file || (stats && mark.revision !== revision(file, stats))) this.reviewed.delete(key)
    }
  }

  checkPreview(key: string, version: string) {
    for (const note of this.notes.values()) {
      if (note.key === key) note.outdated = note.version !== version
    }
    const mark = this.reviewed.get(key)
    if (mark && mark.patch !== version) this.reviewed.delete(key)
  }

  edit(note: ReviewNote) {
    this.dialog.value = this.notes.get(noteId(note)) ?? note
  }

  save(note: ReviewNote) {
    const text = note.text.trim()
    if (text) this.notes.set(noteId(note), { ...note, text })
    else this.notes.delete(noteId(note))
    this.dialog.value = undefined
  }
}

// Session only. Source text and notes never enter exported settings.
const books = new WeakMap<Project, Map<string, ReviewBook>>()
export function reviewBook(project: Project, root: string, branch: string) {
  let branches = books.get(project)
  if (!branches) {
    branches = new Map()
    books.set(project, branches)
  }
  const key = JSON.stringify([root, branch])
  let book = branches.get(key)
  if (!book) {
    book = new ReviewBook()
    branches.set(key, book)
  }
  return book
}

export function reviewFiles(files: Change[], query: string, largest: boolean, stats?: Stats) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  const matched = files.filter((file) => {
    const path = file.path.toLowerCase()
    return terms.every((term) => path.includes(term))
  })
  const size = (file: Change) => {
    const count = stats?.[file.key]
    return count ? count.added + count.removed : -1
  }
  return matched.sort(
    (a, b) => Number(b.staged) - Number(a.staged) || (largest ? size(b) - size(a) : 0),
  )
}

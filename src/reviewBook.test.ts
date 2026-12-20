import { expect, it } from 'vitest'
import { parseStatus } from './model'
import { reviewBook, ReviewBook, patchVersion, reviewFiles, location } from './reviewBook'

const changes = parseStatus('## main\0MM src/app.ts\0 M docs/App.md\0?? src/big.ts\0').files
const [staged, working, docs, big] = changes
const stats = {
  [staged.key]: { added: 1, removed: 1, version: 'head-index' },
  [working.key]: { added: 1, removed: 1, version: 'index-worktree' },
  [docs.key]: { added: 3, removed: 4 },
  [big.key]: { added: 60, removed: 4 },
}
const patch =
  'diff --git a/src/app.ts b/src/app.ts\nindex 1234567..abcdef1 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n'

it('filters by all path fragments and sorts by churn inside each Git version', () => {
  expect(reviewFiles(changes, ' APP src ', true, stats)).toEqual([staged, working])
  expect(reviewFiles(changes, '', true, stats)).toEqual([staged, big, docs, working])
  expect(reviewFiles(changes, '', false, stats)).toEqual([staged, working, docs, big])
})

it('keeps review progress per branch and invalidates changed offscreen files even with identical totals', () => {
  const project = { path: '/tmp/test', commands: [], id: 'p' }
  const book = reviewBook(project, project.path, 'main')
  book.toggle(staged, patch, stats)
  book.toggle(working, patch, stats)
  expect(reviewBook(project, project.path, 'other').reviewed.size).toBe(0)
  expect(reviewBook(project, project.path, 'main')).toBe(book)
  book.reconcile(changes, {
    ...stats,
    [working.key]: { ...stats[working.key], version: 'new edit' },
  })
  expect([...book.reviewed.keys()]).toEqual([staged.key])
  book.reconcile([], undefined)
  expect(book.reviewed.size).toBe(0)
})

it('preserves notes across context changes and keeps old lines and Git versions distinct', () => {
  const book = new ReviewBook()
  const note = {
    key: working.key,
    version: patchVersion(patch + '@@ -1 +1 @@\n-old\n+new\n'),
    lineNumber: 1,
    side: 'deletions' as const,
    text: 'Explain why',
  }
  expect(patchVersion(patch + '@@ -1,12 +1,12 @@\n')).toBe(note.version)
  book.save(note)
  book.save({ ...note, side: 'additions', text: 'Update this' })
  book.save({ ...note, key: staged.key })
  expect(book.notes.size).toBe(3)
  expect(location(note)).toBe('src/app.ts:1 (Working tree, old)')
  book.edit({ ...note, text: '' })
  expect(book.dialog.value).toEqual(note)
  book.save({ ...note, text: ' ' })
  expect(book.notes.size).toBe(2)
  book.toggle(working, patch, stats)
  book.checkPreview(working.key, 'changed')
  expect(location([...book.notes.values()][0])).toContain('earlier diff')
  expect(location([...book.notes.values()][1])).not.toContain('earlier diff')
  expect(book.reviewed.size).toBe(0)
})

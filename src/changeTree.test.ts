import { expect, it } from 'vitest'
import { changeTree } from './changeTree'
import { parseStatus } from './model'

it('builds folders from changed paths, sorting naturally and retaining deleted files', () => {
  const { files } = parseStatus(
    '## main\0 M README.md\0 D src/ui/file10.vue\0?? src/ui/file2.vue\0 M src/index.ts\0',
  )
  const rows = changeTree(files, new Set())
  expect(rows.map((row) => [row.key, row.depth])).toEqual([
    ['folder:src', 0],
    ['folder:src/ui', 1],
    ['-src/ui/file2.vue', 2],
    ['-src/ui/file10.vue', 2],
    ['-src/index.ts', 1],
    ['-README.md', 0],
  ])
  expect(rows[0]).toMatchObject({ count: 3, status: 'M' })
  expect(rows[3]).toMatchObject({ file: { status: 'D' } })
  const collapsed = changeTree(files, new Set(['src/ui']))
  expect(collapsed[1]).toMatchObject({ expanded: false, count: 2, status: 'D' })
  expect(collapsed.map((row) => row.key)).toEqual([
    'folder:src',
    'folder:src/ui',
    '-src/index.ts',
    '-README.md',
  ])
})

it('keeps staged renames and later working edits separate, including their folder state', () => {
  const { files } = parseStatus('## main\0RM src/new.ts\0lib/old.ts\0UU src/conflict\0')
  const staged = changeTree(
    files.filter((f) => f.staged),
    new Set(),
  )
  const working = changeTree(
    files.filter((f) => !f.staged),
    new Set(['src']),
  )
  expect(staged[0]).toMatchObject({ expanded: true, count: 1, status: 'R' })
  expect(staged[1]).toMatchObject({ key: '+src/new.ts', file: { original: 'lib/old.ts' } })
  expect(working).toHaveLength(1)
  expect(working[0]).toMatchObject({ expanded: false, count: 2, status: '!' })
})

it('keeps a deleted file and the new folder replacing it selectable independently', () => {
  const { files } = parseStatus('## main\0 D docs\0?? docs/pages/start.md\0?? external/\0')
  expect(changeTree(files, new Set(['docs'])).map((row) => row.key)).toEqual([
    'folder:docs',
    '-docs',
    '-external/',
  ])
})

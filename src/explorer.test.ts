import { expect, it } from 'vitest'
import { decorations, openFolders, sortEntries, treeRows, type Listing } from './explorer'
import { parseStatus } from './model'

function marks(...changes: string[]) {
  return decorations(parseStatus(['## main', ...changes, ''].join('\0')).files, 'app/')
}

it('propagates status to collapsed ancestors within the project only', () => {
  const status = marks('?? app/.agents/skills/new.md', ' M app/.agents/readme.md', '?? app2/file')
  expect(status.get('.agents/skills')?.status).toBe('U')
  expect(status.get('.agents/skills/new.md')?.status).toBe('U')
  expect(status.get('.agents')?.status).toBe('M')
  expect(status.has('app2/file')).toBe(false)
  expect(status.has('')).toBe(false)
})

it('keeps staged and working tree details, and prioritizes conflicts and edits over new files', () => {
  const status = marks(
    'AM app/src/index.ts',
    'UU app/src/conflict',
    '?? app/src/test',
    ' D app/docs/old',
  )
  expect(status.get('src/index.ts')).toEqual({
    status: 'M',
    details: ['Staged · Added', 'Working tree · Modified'],
  })
  expect(status.get('src')?.status).toBe('!')
  expect(status.get('docs')?.status).toBe('D')
  expect(marks(' M app/lib/file', '?? app/lib/new').get('lib')?.status).toBe('M')
  expect(marks().size).toBe(0)
})

it('orders folders before files, preserving nested expansion when a parent closes', () => {
  const expanded = new Set(['', 'src', 'src/ui'])
  const listings = new Map<string, Listing>([
    [
      '',
      {
        Ok: sortEntries([
          { name: 'file10', folder: false },
          { name: 'file2', folder: false },
          { name: 'src', folder: true },
        ]),
      },
    ],
    ['src', { Ok: [{ name: 'ui', folder: true }] }],
    ['src/ui', { Ok: [] }],
  ])
  const rows = () => treeRows('Demo', expanded, listings)
  expect(rows().map((row) => row.path)).toEqual(['', 'src', 'src/ui', 'file2', 'file10'])
  expect(rows()[2].message).toBe('Empty folder')
  expanded.delete('src')
  expect(openFolders(expanded)).toEqual([''])
  expect(rows().map((row) => row.path)).toEqual(['', 'src', 'file2', 'file10'])
  listings.set('src/ui', { Ok: [{ name: 'new.ts', folder: false }] })
  expanded.add('src')
  expect(openFolders(expanded).sort()).toEqual(['', 'src', 'src/ui'])
  expect(rows()[3]).toMatchObject({ path: 'src/ui/new.ts', depth: 3 })
  expanded.delete('')
  expect(openFolders(expanded)).toEqual([])
  expect(rows()).toHaveLength(1)
})

import { expect, it } from 'vitest'
import { parseStatus } from './model'
import { changedFileCount, summarize } from './gitStats'

it('counts each path once and keeps both diffs for a partially staged file', () => {
  const { files } = parseStatus('## main...origin/main\0MM file\0?? new\0A  image\0')
  const stats = {
    '+file': { added: 2, removed: 3 },
    '-file': { added: 1, removed: 5 },
    '-new': { added: 7, removed: 0 },
    '+image': null,
  }
  expect(changedFileCount(files)).toBe(3)
  expect(summarize(files, stats)).toEqual({ added: 10, removed: 8, partial: false })
  expect(
    summarize(
      files.filter((f) => f.staged),
      stats,
    ),
  ).toEqual({ added: 2, removed: 3, partial: false })
  expect(summarize(files, undefined)).toBeUndefined()
})

it('marks unavailable counts and unresolved conflicts as partial', () => {
  const { files } = parseStatus('## main\0UU unresolved\0?? too-large\0 M other\0')
  expect(
    summarize(files, {
      '-unresolved': { added: 100, removed: 20 },
      '-other': { added: 1, removed: 2 },
    }),
  ).toEqual({ added: 1, removed: 2, partial: true })
})

it('identifies new branches and detached checkouts', () => {
  expect(parseStatus('## No commits yet on initial\0').branch).toBe('initial')
  expect(parseStatus('## HEAD (no branch)\0').branch).toBe('Detached HEAD')
})

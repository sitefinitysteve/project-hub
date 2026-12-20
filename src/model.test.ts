import { it, expect } from 'vitest'
import { quote, imported, alreadySaved, parseStatus, title } from './model'
it('keeps both diffs for a partially staged path and consumes rename pairs', () => {
  const view = parseStatus(
    '## dev...origin/dev\0MM file.ts\0R  new name\0old name\0?? other\0UU conflict\0',
  )
  expect(view.branch).toBe('dev')
  expect(view.files.map((f) => f.key)).toEqual([
    '+file.ts',
    '-file.ts',
    '+new name',
    '-other',
    '-conflict',
  ])
  expect(view.files[2].original).toBe('old name')
  expect(view.files[4].status).toBe('!')
})
it('imports stopped commands, keeps their directory, and skips duplicates', () => {
  const m = { directory: 'apps/web', file: 'package.json', runner: 'bun', scripts: [] }
  const c = imported(m, "it's dev", false)
  expect(c.autoStart || c.autoRestart).toBe(false)
  expect(c.directory).toBe('apps/web')
  expect(c.script).toBe("bun run 'it'\\''s dev'")
  expect(quote("it's dev", true)).toBe("'it''s dev'")
  const p = { id: 'p', path: 'C:\\Dev\\MyProject', commands: [c] }
  expect(alreadySaved(p, m, "it's dev", false)).toBe(true)
  expect(title(p)).toBe('MyProject')
  expect(title({ ...p, alias: 'Demo' })).toBe('Demo')
})

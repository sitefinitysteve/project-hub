import { it, expect } from 'vitest'
import { appName, quote, imported, commandKey, parseStatus, title } from './model'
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
  const c = imported(m, ["it's dev", 'test'], false)
  expect(c.autoStart || c.autoRestart).toBe(false)
  expect(c.directory).toBe('apps/web')
  expect(c.script).toBe("bun run 'it'\\''s dev'")
  expect(quote("it's dev", true)).toBe("'it''s dev'")
  const p = { id: 'p', path: 'C:\\Dev\\MyProject', commands: [c] }
  expect(commandKey(p.path, c)).toBe(
    commandKey(p.path, { ...c, directory: p.path + '\\apps\\web' }),
  )
  expect(title(p)).toBe('MyProject')
  expect(title({ ...p, alias: 'Demo' })).toBe('Demo')
})
it('copies T3 panel names and literal command bodies into stopped root commands', () => {
  const m = { directory: '', file: 'T3 Code', runner: null, scripts: [] }
  const body = "./Scripts/build-app.sh --run\necho 'done'"
  const c = imported(m, ['Build & Run', body], true)
  expect(c).toMatchObject({
    name: 'Build & Run',
    script: body,
    directory: '',
    autoStart: false,
    autoRestart: false,
  })
  const test = imported(m, ['Tests', 'npm test'], false)
  const npm = imported({ ...m, file: 'package.json', runner: 'npm' }, ['test', 'vitest'], false)
  const key = (cmd: typeof c) => commandKey('/project', cmd)
  expect(key(test)).toBe(key(npm))
  expect(key(test)).toBe(key({ ...npm, directory: '/project/' }))
  expect(key(test)).not.toBe(key({ ...npm, directory: 'packages/other' }))
  expect(key(test)).not.toBe(key(c))
})

it('names each project action using the selected app or the platform default', () => {
  const apps = { fileManagerApp: '/Applications/Bloom.app', editorApp: null }
  expect(appName(apps, 'editorApp', false)).toBe('VS Code')
  expect(appName(apps, 'fileManagerApp', false)).toBe('Bloom')
  expect(appName({}, 'fileManagerApp', false)).toBe('Finder')
  expect(appName({}, 'fileManagerApp', true)).toBe('Explorer')
  expect(appName({ editorApp: 'C:\\Program Files\\Example Editor.EXE' }, 'editorApp', true)).toBe(
    'Example Editor',
  )
  const path = 'C:\\Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe'
  const editors = [
    { name: 'VS Code Insiders', path },
    { name: 'Zed', path: 'C:\\Programs\\Zed\\Zed.exe' },
  ]
  expect(appName({}, 'editorApp', true, editors)).toBe('VS Code Insiders')
  expect(appName({ editorApp: editors[1].path }, 'editorApp', true, editors)).toBe('Zed')
  expect(appName({}, 'editorApp', true)).toBe('Editor')
})

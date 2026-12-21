// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { configure } from 'mobx'
import { invoke } from '@tauri-apps/api/core'
import Changes from './Changes'
import type { Project } from './model'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  Channel: class {
    id = 1
  },
}))
const ipc = vi.mocked(invoke)
const target = { remote: 'origin', publish: false }
let project: Project
let status: string
let image: string | undefined
let commitError: string
let pushError: string
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const show = () => render(<Changes project={project} onSummary={vi.fn()} />)
const message = () => screen.getByLabelText<HTMLTextAreaElement>('Commit message')
const setMessage = (value: string) => fireEvent.change(message(), { target: { value } })

beforeEach(() => {
  configure({ enforceActions: 'never' })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  project = { id: 'test', path: '/tmp/' + crypto.randomUUID(), commands: [] }
  status = '## main...origin/main\0MM README.md\0'
  commitError = pushError = ''
  image = undefined
  ipc.mockImplementation(async (cmd, args) => {
    switch (cmd) {
      case 'status':
        return [project.path, status]
      case 'explorer_status':
        return ['', status, 'node_modules/\0']
      case 'list_folders':
        return {
          '': {
            Ok: [
              { name: 'node_modules', folder: true },
              { name: 'README.md', folder: false },
              { name: 'Guide.md', folder: false },
            ],
          },
        }
      case 'read_text':
        return '# Unchanged guide'
      case 'line_stats':
        return {}
      case 'diff':
        return {
          text: '',
          compact: false,
          truncated: false,
          images: image && { Ok: { before: 'data:image/png;base64,QQ==', after: image } },
        }
      case 'markdown':
        return '# Preview title'
      case 'push_target':
        return target
      case 'stage_all':
        status = '## main...origin/main\0A  README.md\0'
        return
      case 'commit':
        if (commitError) throw commitError
        status = '## main...origin/main [ahead 1]\0'
        return
      case 'push':
        if (pushError) throw pushError
        status = '## main...origin/main\0'
        return
      default:
        throw new Error(cmd + JSON.stringify(args))
    }
  })
})
afterEach(() => {
  cleanup()
  ipc.mockReset()
  localStorage.clear()
})

it('stages explicitly and commits the note locally with the keyboard shortcut', async () => {
  status = '## main...origin/main\0?? README.md\0'
  show()
  await screen.findByLabelText('Commit message')
  setMessage('  ')
  fireEvent.click(button('Commit'))
  expect(document.activeElement).toBe(message())
  expect(screen.getByText('Enter a commit message.')).toBeTruthy()
  setMessage('Add docs')
  expect(button('Commit').disabled).toBe(false)
  fireEvent.click(button('Stage All'))
  await screen.findByText('Unstage All')
  setMessage('Add docs\n\nExplain setup.\nKeep examples.')
  fireEvent.keyDown(message(), { key: 'Enter', metaKey: true })
  await screen.findByText('Working tree clean')
  expect(ipc).toHaveBeenCalledWith('commit', {
    root: project.path,
    branch: 'main',
    message: 'Add docs\n\nExplain setup.\nKeep examples.',
  })
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'push')).toBe(false)
  expect(button(/Push 1/).disabled).toBe(false)
})

it('keeps a failed commit draft and allows retrying a rejected push without committing again', async () => {
  commitError = 'Hook rejected the message'
  show()
  await screen.findByLabelText('Commit message')
  setMessage('First try')
  fireEvent.click(button('More commit actions'))
  fireEvent.click(screen.getByRole('menuitem', { name: /Commit & Push/ }))
  await screen.findByText(commitError)
  expect(message().value).toBe('First try')
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'push')).toBe(false)
  commitError = ''
  pushError = 'Offline'
  setMessage('Corrected')
  fireEvent.click(button('More commit actions'))
  fireEvent.click(screen.getByRole('menuitem', { name: /Commit & Push/ }))
  await screen.findByText(/Committed locally.*Offline/)
  await screen.findByText('Working tree clean')
  pushError = ''
  fireEvent.click(button(/Push 1/))
  await screen.findByText('Pushed to origin/main.')
  expect(ipc).toHaveBeenCalledWith('push', {
    root: project.path,
    branch: 'main',
    destination: target,
  })
  expect(ipc.mock.calls.filter(([cmd]) => cmd === 'commit')).toHaveLength(2)
})

it('restores drafts per branch and switches between diff, preview and raw Markdown', async () => {
  const pane = show()
  await screen.findByLabelText('Commit message')
  setMessage('Keep my note')
  fireEvent.click(button('Preview'))
  await screen.findByRole('heading', { name: 'Preview title' })
  fireEvent.click(button('Raw'))
  expect(screen.getByText('# Preview title')).toBeTruthy()
  pane.unmount()
  status = '## feature\0M  README.md\0'
  show()
  await screen.findByLabelText('Commit message')
  expect(message().value).toBe('')
  status = '## main...origin/main\0M  README.md\0UU another\0'
  fireEvent.click(screen.getByTitle('Refresh changes'))
  await waitFor(() => expect(message().value).toBe('Keep my note'))
  expect(button('Commit').disabled).toBe(true)
  expect(button('Stage All').disabled).toBe(true)
})

it('keeps the split menu keyboard accessible and retains the message when collapsed', async () => {
  show()
  await screen.findByLabelText('Commit message')
  setMessage('Local note')
  const options = button('More commit actions')
  fireEvent.keyDown(options, { key: 'ArrowDown' })
  const [local, both] = screen.getAllByRole('menuitem')
  expect(document.activeElement).toBe(local)
  fireEvent.keyDown(local, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(both)
  fireEvent.keyDown(both, { key: 'Escape' })
  expect(document.activeElement).toBe(options)
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(button('Changes'))
  expect(screen.queryByLabelText('Commit message')).toBeNull()
  fireEvent.click(button('Changes'))
  expect(message().value).toBe('Local note')
  expect(ipc.mock.calls.some(([cmd]) => cmd === 'commit' || cmd === 'push')).toBe(false)
})

it('offers to include all unstaged changes, preserves a cancelled draft and only pushes after confirmation', async () => {
  status = '## main...origin/main\0 M README.md\0?? new [1].ts\0'
  const expected = status
  show()
  await screen.findByLabelText('Commit message')
  setMessage('All changes')
  fireEvent.keyDown(message(), { key: 'Enter', metaKey: true })
  expect(button('Commit All')).toBe(document.activeElement)
  fireEvent.keyDown(button('Commit All'), { key: 'Escape' })
  expect(message()).toBe(document.activeElement)
  fireEvent.click(button('Commit'))
  fireEvent.click(button('Cancel'))
  expect(screen.queryByLabelText('Confirm all changes')).toBeNull()
  expect(ipc.mock.calls.some(([cmd]) => ['commit', 'push', 'stage_all'].includes(cmd))).toBe(false)
  expect(message().value).toBe('All changes')
  fireEvent.click(button('More commit actions'))
  fireEvent.click(screen.getByRole('menuitem', { name: /Commit & Push/ }))
  const prompt = screen.getByLabelText('Confirm all changes')
  expect(prompt.textContent).toContain('all 2 files')
  expect(prompt.textContent).toContain('1 untracked file')
  expect(prompt.textContent).toContain('origin/main')
  fireEvent.click(button('Commit All & Push'))
  await screen.findByText('Pushed to origin/main.')
  expect(screen.queryByLabelText('Confirm all changes')).toBeNull()
  expect(ipc).toHaveBeenCalledWith('commit', {
    root: project.path,
    branch: 'main',
    message: 'All changes',
    stageAllStatus: expected,
  })
  expect(
    ipc.mock.calls.map(([cmd]) => cmd).filter((cmd) => cmd === 'commit' || cmd === 'push'),
  ).toEqual(['commit', 'push'])
})

it('opens a full Explorer with ignored folders, unchanged previews and both Git versions', async () => {
  show()
  await screen.findByLabelText('Commit message')
  setMessage('Work in progress')
  fireEvent.click(button('Explorer'))
  const ignored = await screen.findByRole('treeitem', { name: 'node_modules' })
  await waitFor(() => expect(ignored.classList.contains('ignored')).toBe(true))
  fireEvent.click(screen.getByRole('treeitem', { name: 'Guide.md' }))
  await screen.findByRole('heading', { name: 'Unchanged guide' })
  expect(screen.queryByRole('button', { name: 'Stage' })).toBeNull()
  fireEvent.click(screen.getByRole('treeitem', { name: /README.md, Staged.*Working tree/ }))
  expect(button('Stage').disabled).toBe(false)
  fireEvent.click(button('Staged'))
  expect(button('Unstage').disabled).toBe(false)
  fireEvent.click(button('List'))
  expect(screen.queryByRole('tree')).toBeNull()
  expect(message().value).toBe('Work in progress')
})

it('reviews both versions together and returns to the selected diff without mixing staged and working edits', async () => {
  class Observer {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() {
      this.callback([{ isIntersecting: true }])
    }
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  try {
    show()
    await screen.findByText('No text differences.')
    const requests = () => ipc.mock.calls.filter(([cmd]) => cmd === 'diff')
    fireEvent.click(button('Split'))
    expect(requests()).toHaveLength(1)
    fireEvent.click(button('Review all changes'))
    await waitFor(() => expect(screen.getAllByText('No text differences.')).toHaveLength(2))
    expect(
      requests()
        .slice(-2)
        .map(([, args]) => args),
    ).toEqual(
      [true, false].map((staged) => ({
        root: project.path,
        file: expect.objectContaining({ path: 'README.md', staged }),
        full: false,
      })),
    )
    fireEvent.click(
      document.querySelectorAll<HTMLButtonElement>('.review-section button[title="README.md"]')[1],
    )
    await screen.findByText('No text differences.')
    expect(button('Review all changes').getAttribute('aria-pressed')).toBe('false')
    expect(requests().at(-1)?.[1]).toEqual(
      expect.objectContaining({ file: expect.objectContaining({ staged: false }) }),
    )
    fireEvent.click(button('Full File'))
    await waitFor(() =>
      expect(requests().at(-1)?.[1]).toEqual(expect.objectContaining({ full: true })),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})

it('navigates and marks reviews without intercepting typing or staging changes', async () => {
  status = '## main\0MM README.md\0 M src/other.ts\0'
  show()
  await screen.findByText('No text differences.')
  fireEvent.keyDown(message(), { key: 'v' })
  expect(button(/0 of 3 reviewed/)).toBeTruthy()
  fireEvent.keyDown(document, { key: 'v' })
  await screen.findByText('No text differences.')
  expect(button(/1 of 3 reviewed/)).toBeTruthy()
  expect(button('Stage')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'k' })
  await screen.findByText('No text differences.')
  expect(button('Mark as unreviewed')).toBeTruthy()
  const filter = screen.getByLabelText('Filter changed files')
  fireEvent.change(filter, { target: { value: 'src other' } })
  fireEvent.keyDown(filter, { key: 'j' })
  expect(button(/0 of 1 reviewed/)).toBeTruthy()
  expect(screen.queryByText('Stage All')).toBeNull()
  fireEvent.keyDown(filter, { key: 'Enter' })
  await screen.findByText('No text differences.')
  expect(document.querySelector('.file-heading')?.textContent).toContain('src/other.ts')
  expect(
    ipc.mock.calls.some(([cmd]) => ['toggle', 'toggle_hunk', 'stage_all', 'commit'].includes(cmd)),
  ).toBe(false)
})

it('keeps image controls independent of the text mode and refreshes both previews and controls', async () => {
  status = '## main\0 M photo.png\0 M notes.txt\0'
  localStorage.setItem('view', 'Split')
  image = 'data:image/png;base64,Qg=='
  show()
  await screen.findByRole('slider', { name: /divider/ })
  expect(screen.queryByRole('button', { name: 'Split' })).toBeNull()
  fireEvent.click(button('Fade'))
  image = 'data:image/png;base64,Qw=='
  fireEvent.click(screen.getByTitle('Refresh changes'))
  await waitFor(() => expect(screen.getByAltText<HTMLImageElement>(/After/).src).toBe(image))
  expect(button('Fade').getAttribute('aria-pressed')).toBe('true')
  image = undefined
  fireEvent.keyDown(document, { key: 'j' })
  await screen.findByText('No text differences.')
  expect(button('Split').getAttribute('aria-pressed')).toBe('true')
})

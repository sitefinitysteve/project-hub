// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import BuildStorage from './BuildStorage'
import type { Usage } from './builds'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const usage: Usage = {
  project: 'app',
  projectBytes: 7_000_000_000,
  includedInTotal: true,
  folders: [],
  partial: false,
  live: true,
  outputs: [
    {
      path: '/app/a/target',
      kind: 'artifacts',
      bytes: 1_000_000_000,
      inProject: true,
      blocked: null,
    },
    {
      path: '/app/b/target',
      kind: 'combined',
      bytes: 2_000_000_000,
      inProject: true,
      blocked: null,
    },
    {
      path: '/shared',
      kind: 'intermediate',
      bytes: 100_000_000_000,
      inProject: false,
      blocked: 'Shared cache',
    },
  ],
}
const props = {
  project: { id: 'app', path: '/app', commands: [] },
  usage,
  active: false,
  cleaning: false,
  windows: false,
  refreshing: false,
  onClose: vi.fn(),
  onCleaningChange: vi.fn(),
  onRefresh: vi.fn(),
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('confirms only local folders together, then remeasures project size', async () => {
  render(<BuildStorage {...props} />)
  expect(screen.getByText('7 GB')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Clean Up Rust Builds · 3 GB/ }))
  const prompt = screen.getByLabelText('Confirm cleanup').textContent
  expect(prompt).toContain('/app/a/target\n/app/b/target')
  expect(prompt).not.toContain('/shared')
  fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
  await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce())
  expect(invoke).toHaveBeenCalledExactlyOnceWith('clean_build', {
    id: 'app',
    targets: ['/app/a/target', '/app/b/target'],
  })
})

it('does not clean active projects, cancelled confirmations or external-only output', async () => {
  const { rerender } = render(<BuildStorage {...props} active />)
  const button = screen.getByRole('button', { name: /Clean Up Rust Builds/ })
  fireEvent.click(button)
  expect(screen.queryByLabelText('Confirm cleanup')).toBeNull()
  rerender(<BuildStorage {...props} />)
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(invoke).not.toHaveBeenCalled()
  rerender(<BuildStorage {...props} usage={{ ...usage, outputs: usage.outputs.slice(2) }} />)
  expect(screen.queryByRole('button', { name: /Clean Up Rust Builds/ })).toBeNull()
})

it('cleans only the selected Node install in a mixed project and refreshes', async () => {
  const node = {
    kind: 'node' as const,
    revision: 'original',
    path: '/app/web/node_modules',
    bytes: 500_000_000,
    blocked: null,
  }
  const mixed: Usage = {
    ...usage,
    folders: [
      node,
      { ...node, path: '/app/api/node_modules', blocked: 'Git-tracked files' },
      { ...node, kind: 'composer', path: '/app/vendor' },
    ],
  }
  render(<BuildStorage {...props} usage={mixed} />)
  expect(screen.getByText('PHP · Composer dependencies')).toBeTruthy()
  expect(screen.getByText('Git-tracked files')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Clean Up Rust Builds · 3 GB/ })).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Clear' })).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Clear', description: node.path }))
  const prompt = screen.getByLabelText('Confirm cleanup').textContent
  expect(prompt).toContain(node.path)
  expect(prompt).toContain('500 MB')
  fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
  await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce())
  expect(invoke).toHaveBeenCalledExactlyOnceWith('clean_dependencies', {
    id: 'app',
    target: node.path,
    revision: node.revision,
    bytes: node.bytes,
  })
})

it('prevents node cleanup if a command starts during confirmation', async () => {
  const data: Usage = {
    ...usage,
    outputs: [],
    folders: [
      {
        kind: 'node',
        revision: 'original',
        path: '/app/node_modules',
        bytes: 10_000,
        blocked: null,
      },
    ],
  }
  const { rerender } = render(<BuildStorage {...props} usage={data} />)
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  rerender(<BuildStorage {...props} usage={data} active />)
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Delete Permanently' }).disabled,
  ).toBe(true)
  expect(screen.getByText('Stop this project’s commands before cleanup.')).toBeTruthy()
  expect(invoke).not.toHaveBeenCalled()
})

it.each(['vendor', 'node_modules'] as const)(
  'confirms just the displayed %s in the selected project',
  async (name) => {
    const folders: Usage['folders'] = ['', '/apps/web'].flatMap((dir) => [
      {
        kind: 'composer' as const,
        revision: 'original',
        path: '/app' + dir + '/vendor',
        bytes: 20000,
        blocked: null,
      },
      {
        kind: 'node' as const,
        revision: 'original',
        path: '/app' + dir + '/node_modules',
        bytes: 20000,
        blocked: null,
      },
    ])
    const target = '/app/apps/web/' + name
    const { rerender } = render(<BuildStorage {...props} usage={{ ...usage, folders }} />)
    const clickTarget = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Clear', description: target }))
    clickTarget()
    const prompt = screen.getByLabelText('Confirm cleanup')
    expect(prompt.querySelector('.path')?.textContent).toBe(target)
    expect(prompt.textContent).toContain(`Are you sure you want to delete ${name}?`)
    expect(prompt.textContent).toContain(`multiple ${name} folders`)
    expect(prompt.textContent).not.toContain('different package versions')
    expect(invoke).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(invoke).not.toHaveBeenCalled()
    clickTarget()
    rerender(
      <BuildStorage
        {...props}
        usage={{ ...usage, folders: folders.filter((f) => f.path !== target) }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
    expect(invoke).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    rerender(<BuildStorage {...props} usage={{ ...usage, folders }} />)
    clickTarget()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalledOnce())
    expect(invoke).toHaveBeenCalledExactlyOnceWith('clean_dependencies', {
      id: 'app',
      target,
      revision: 'original',
      bytes: 20000,
    })
  },
)

it('requires fresh confirmation for a same-size replacement and hides Clear for incomplete scans', () => {
  const folder = {
    kind: 'composer' as const,
    path: '/app/vendor',
    bytes: 4000,
    blocked: null,
    revision: 'first',
  }
  const data = { ...usage, folders: [folder] }
  const { rerender } = render(<BuildStorage {...props} usage={data} />)
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  rerender(
    <BuildStorage
      {...props}
      usage={{ ...data, folders: [{ ...folder, revision: 'replacement' }] }}
    />,
  )
  expect(screen.getByRole('alert').textContent).toContain('changed')
  fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }))
  expect(invoke).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
  expect(screen.queryByLabelText('Confirm cleanup')).toBeNull()
  rerender(<BuildStorage {...props} usage={{ ...data, partial: true }} />)
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
})

it('explains install risks and defaults to Cancel while protected folders stay locked', () => {
  const folder = {
    kind: 'composer' as const,
    path: '/app/vendor',
    bytes: 4000,
    blocked: null,
    revision: 'first',
    missingLockfile: true,
    hasLinks: true,
  }
  const { rerender } = render(<BuildStorage {...props} usage={{ ...usage, folders: [folder] }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  const cancel = screen.getByRole('button', {
    name: 'Cancel',
    description: /vendor.*composer.lock.*different package versions.*symbolic links.*local edits/,
  })
  expect(document.activeElement).toBe(cancel)
  fireEvent.click(cancel)
  const blocked = 'Protected location. Clearing it could affect other projects or system tools.'
  rerender(<BuildStorage {...props} usage={{ ...usage, folders: [{ ...folder, blocked }] }} />)
  expect(screen.getByText(blocked)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  expect(invoke).not.toHaveBeenCalled()
})

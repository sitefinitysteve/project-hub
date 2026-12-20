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
  })
})

it('prevents node cleanup if a command starts during confirmation', async () => {
  const data: Usage = {
    ...usage,
    outputs: [],
    folders: [{ kind: 'node', path: '/app/node_modules', bytes: 10_000, blocked: null }],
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

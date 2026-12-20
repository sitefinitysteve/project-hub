// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import SidebarChanges from './SidebarChanges'

it('shows a distinct file count alongside optional line totals and hides it when clean', () => {
  const props = { narrow: false, className: '', onClick: vi.fn() }
  const { getByTitle, queryByTitle, getByText, rerender, unmount } = render(
    <SidebarChanges {...props} summary={{ files: 83, lines: { added: 8203, removed: 4449 } }} />,
  )
  expect(getByTitle('83 changed files').textContent).toBe('83')
  expect(getByText('+' + (8203).toLocaleString())).toBeTruthy()
  expect(getByText('−' + (4449).toLocaleString())).toBeTruthy()
  rerender(<SidebarChanges {...props} summary={{ files: 1 }} />)
  expect(getByTitle('1 changed file').textContent).toBe('1')
  rerender(<SidebarChanges {...props} />)
  expect(queryByTitle('1 changed file')).toBeNull()
  unmount()
})

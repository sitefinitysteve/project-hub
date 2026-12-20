// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import Patch from './Patch'
import { ReviewBook, patchVersion } from './reviewBook'

const file = { path: 'example.ts', status: 'M', staged: false, key: '-example.ts' }
const header = `diff --git a/example.ts b/example.ts
index aaaaaaa..bbbbbbb 100644
--- a/example.ts
+++ b/example.ts
`
const patch = {
  text:
    header +
    `@@ -1,2 +1,2 @@
-old
+new
 context
@@ -20,2 +20,2 @@
 context
-before
+after
`,
  compact: false,
  truncated: false,
}
const onHunk = vi.fn()
const props = { file, patch, mode: 'Unified', busy: false, onHunk }

beforeEach(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('ResizeObserver', Observer)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  onHunk.mockClear()
})

it('attaches hunk actions to the displayed patch and the correct Git version', () => {
  const { rerender } = render(<Patch {...props} />)
  fireEvent.click(screen.getByText('Stage hunk 2'))
  expect(onHunk).toHaveBeenCalledWith(file, patch.text, 1)
  const staged = { ...file, staged: true, key: '+example.ts' }
  rerender(<Patch {...props} mode="Split" file={staged} />)
  fireEvent.click(screen.getByText('Unstage hunk 1'))
  expect(onHunk).toHaveBeenCalledWith(staged, patch.text, 0)
  rerender(<Patch {...props} busy />)
  fireEvent.click(screen.getByText('Stage hunk 1'))
  expect(onHunk).toHaveBeenCalledTimes(2)
})

it('keeps large text patches in Pierre and warns when Git only returns changed sections', () => {
  const text = header + '@@ -1 +1,6001 @@\n context\n' + '+added\n'.repeat(6000)
  const { container } = render(
    <Patch {...props} mode="Full File" patch={{ ...patch, text, compact: true }} />,
  )
  expect(screen.getByText(/Showing changed sections/)).toBeTruthy()
  expect(container.querySelector('diffs-container')).toBeTruthy()
  expect(container.querySelector('canvas')).toBeNull()
  expect(container.querySelector('.plain')).toBeNull()
})

it.each([
  '',
  'diff --cc example.ts\n@@@ -1 -1 +1 @@@\n++merged\n',
  'diff --git a/image b/image\nBinary files a/image and b/image differ',
  'diff --git a/old b/new\nsimilarity index 100%\nrename from old\nrename to new',
])('preserves Git summaries and empty previews for %s', (text) => {
  const { container } = render(<Patch {...props} patch={{ ...patch, text }} />)
  expect(container.querySelector('.plain')?.textContent).toBe(text || 'No text differences.')
})
it('does not parse or offer hunk actions on a truncated patch', () => {
  const { container } = render(<Patch {...props} patch={{ ...patch, truncated: true }} />)
  expect(screen.getByText(/Preview limited/)).toBeTruthy()
  expect(container.querySelector('.plain')?.textContent).toBe(patch.text)
  expect(screen.queryByRole('button')).toBeNull()
})

it('shows a note and hunk control on the same line and hides the note after the patch changes', () => {
  const book = new ReviewBook()
  book.save({
    key: file.key,
    version: patchVersion(patch.text),
    lineNumber: 2,
    side: 'additions',
    text: 'Check the value',
  })
  const { rerender } = render(<Patch {...props} book={book} />)
  fireEvent.click(screen.getByText('Check the value'))
  expect(book.dialog.value).toMatchObject({ lineNumber: 2, text: 'Check the value' })
  expect(screen.getByText('Stage hunk 1')).toBeTruthy()
  rerender(
    <Patch
      {...props}
      book={book}
      patch={{ ...patch, text: patch.text.replace('bbbbbbb', 'ccccccc') }}
    />,
  )
  expect(screen.queryByText('Check the value')).toBeNull()
  expect(book.notes.size).toBe(1)
})

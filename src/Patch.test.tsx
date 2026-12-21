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

const photo = { ...file, path: 'photo.png', key: '-photo.png' }
const before = 'data:image/png;base64,QQ=='
const after = 'data:image/png;base64,Qg=='
const binary = { ...patch, text: 'Binary files a/photo.png and b/photo.png differ' }
const comparison = { ...binary, images: { Ok: { before, after } } }

it('swipes, fades, and lays out both versions without changing the text diff mode', () => {
  render(<Patch {...props} file={photo} patch={comparison} />)
  expect(screen.getByAltText<HTMLImageElement>(/Before/).src).toBe(before)
  expect(screen.getByAltText<HTMLImageElement>(/After/).src).toBe(after)
  expect(screen.queryByText(binary.text)).toBeNull()
  fireEvent.input(screen.getByRole('slider', { name: /divider/ }), { target: { value: '67' } })
  expect(screen.getByAltText(/After/).style.clipPath).toContain('67%')
  fireEvent.click(screen.getByRole('button', { name: 'Fade' }))
  fireEvent.input(screen.getByRole('slider', { name: /opacity/ }), { target: { value: '20' } })
  expect(screen.getByAltText(/After/).style.opacity).toBe('0.2')
  expect(screen.getByAltText(/After/).style.clipPath).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Side by side' }))
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.getAllByRole('img')).toHaveLength(2)
  expect(screen.getByAltText(/After/).style.opacity).toBe('')
})

it.each([
  { before: null, after, label: /After/ },
  { before, after: null, label: /Before/ },
])('shows only the available $label image in review all', ({ before, after, label }) => {
  const images = { Ok: { before, after } }
  render(<Patch {...props} embedded file={photo} patch={{ ...binary, images }} />)
  expect(screen.getByRole('img', { name: label })).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.queryByRole('slider')).toBeNull()
})

it('preserves the Git summary if an image cannot load or exceeds the limit', () => {
  const view = render(<Patch {...props} file={photo} patch={comparison} />)
  fireEvent.error(screen.getByAltText(/After/))
  expect(screen.getByText(binary.text)).toBeTruthy()
  const images = { Err: 'File exceeds the 512 KiB preview limit.' }
  view.rerender(<Patch {...props} file={photo} patch={{ ...binary, images }} />)
  expect(screen.getByText(/512 KiB/)).toBeTruthy()
  expect(screen.getByText(binary.text)).toBeTruthy()
})

it('keeps the source diff and hunk actions available for text images', () => {
  const svg = { ...file, path: 'example.svg', key: '-example.svg' }
  render(<Patch {...props} file={svg} patch={{ ...patch, images: comparison.images }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Source' }))
  fireEvent.click(screen.getByText('Stage hunk 1'))
  expect(onHunk).toHaveBeenCalledWith(svg, patch.text, 0)
  fireEvent.click(screen.getByRole('button', { name: 'Swipe' }))
  expect(screen.getByRole('slider')).toBeTruthy()
})

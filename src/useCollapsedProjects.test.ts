import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadCollapsedProjects } from './useCollapsedProjects'

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('remembers collapsed projects across launches and forgets expanded or removed ones', () => {
  const report = vi.fn()
  const initial = loadCollapsedProjects(report)
  expect(initial.size).toBe(0)
  initial.add('first')
  initial.add('second')

  const reopened = loadCollapsedProjects(report)
  expect([...reopened]).toEqual(['first', 'second'])
  reopened.delete('first')
  expect([...loadCollapsedProjects(report)]).toEqual(['second'])

  reopened.clear()
  expect(loadCollapsedProjects(report).size).toBe(0)
  expect(report).not.toHaveBeenCalled()
})

it('recovers from a malformed preference on the next toggle', () => {
  localStorage.setItem('collapsedProjects', '{')
  const report = vi.fn()
  const collapsed = loadCollapsedProjects(report)
  expect(collapsed.size).toBe(0)
  expect(report).toHaveBeenCalledOnce()
  collapsed.add('first')
  expect(loadCollapsedProjects(report).has('first')).toBe(true)
})

import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCollapsedProjects } from './useCollapsedProjects'

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('remembers collapsed projects across launches and forgets expanded or removed ones', async () => {
  const report = vi.fn()
  const initial = useCollapsedProjects(report)
  expect(initial.size).toBe(0)
  initial.add('first')
  initial.add('second')
  await nextTick()

  const reopened = useCollapsedProjects(report)
  expect([...reopened]).toEqual(['first', 'second'])
  reopened.delete('first')
  await nextTick()
  expect([...useCollapsedProjects(report)]).toEqual(['second'])

  reopened.clear()
  await nextTick()
  expect(useCollapsedProjects(report).size).toBe(0)
  expect(report).not.toHaveBeenCalled()
})

it('recovers from a malformed preference on the next toggle', async () => {
  localStorage.setItem('collapsedProjects', '{')
  const report = vi.fn()
  const collapsed = useCollapsedProjects(report)
  expect(collapsed.size).toBe(0)
  expect(report).toHaveBeenCalledOnce()
  collapsed.add('first')
  await nextTick()
  expect(useCollapsedProjects(report).has('first')).toBe(true)
})

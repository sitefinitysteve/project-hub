import { expect, it } from 'vitest'
import { newCommand, type Project } from './model'
import { projectGap, reordered, sidebarItems } from './projectOrder'

const projects: Project[] = ['a', 'b', 'c'].map((id) => ({
  id,
  path: '/tmp/' + id,
  commands: [newCommand()],
}))
const sections = [
  [0, 50],
  [50, 350],
  [350, 400],
].map(([top, bottom]) => ({
  getBoundingClientRect: () => ({ top, bottom }),
}))
const viewport = { top: 0, bottom: 400 }

it('keeps both sides of the source and its commands as no-op drop zones', () => {
  for (const y of [26, 50, 170, 300, 350, 374]) {
    expect(projectGap(sections, viewport, y, 1)).toBe(-1)
  }
})

it('targets whole projects including collapsed and expanded sections', () => {
  expect(projectGap(sections, viewport, 10, 2)).toBe(0)
  expect(projectGap(sections, viewport, 100, 2)).toBe(1)
  expect(projectGap(sections, viewport, 310, 0)).toBe(2)
  expect(projectGap(sections, viewport, 390, 0)).toBe(3)
})

it('rejects offscreen insertion lines in a scrolled list', () => {
  const scrolled = { top: 70, bottom: 320 }
  expect(projectGap(sections, scrolled, 100, 2)).toBe(-1)
  expect(projectGap(sections, scrolled, 300, 0)).toBe(-1)
})

it('preserves project and command identities and leaves the saved order intact until success', () => {
  const [a, b, c] = projects
  const next = reordered(projects, 0, 2)
  expect(next).toEqual([b, c, a])
  expect(next[2]).toBe(a)
  expect(next[2].commands[0]).toBe(a.commands[0])
  expect(reordered(next, 2, 0)).toEqual([a, b, c])
  expect(projects).toEqual([a, b, c])
})

it('skips saves for unchanged or out-of-range moves', () => {
  expect(reordered(projects, 1, 1)).toBe(projects)
  expect(reordered(projects, 0, -1)).toBe(projects)
  expect(reordered(projects, 2, 3)).toBe(projects)
})

it('keeps the default order for existing projects and reconciles saved rows by command ID', () => {
  const command = { ...newCommand(), id: 'tests', name: 'Renamed' }
  const project = { ...projects[0], commands: [command, { ...newCommand(), id: 'new' }] }
  expect(sidebarItems(project).map((item) => item.id)).toEqual([
    'changes',
    'tests',
    'command:tests',
    'command:new',
  ])
  const rows = sidebarItems({
    ...project,
    sidebarOrder: ['changes', 'command:removed', 'command:tests', 'tests', 'changes'],
  })
  expect(rows.map((item) => item.id)).toEqual(['changes', 'command:tests', 'command:new', 'tests'])
  expect(rows[1].label).toBe('Renamed')
  expect(rows[1].command).toBe(command)
})

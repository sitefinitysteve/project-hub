import { expect, it } from 'vitest'
import { PaneLayout } from './panes'

it('opens beside the focused command and never duplicates a terminal', () => {
  const layout = new PaneLayout()
  layout.open('dev')
  layout.open('share', true)
  layout.open('dev', true)
  layout.open('test', true)
  expect(layout.panes.map((p) => p.id)).toEqual(['dev', 'test', 'share'])
  expect(layout.active).toBe('test')
})

it('replaces just the focused pane, preserving widths and neighboring commands', () => {
  const layout = new PaneLayout()
  layout.open('dev')
  layout.open('share', true)
  layout.panes[1].weight = 1.5
  layout.open('test')
  expect(layout.panes).toEqual([
    { id: 'dev', weight: 1 },
    { id: 'test', weight: 1.5 },
  ])
  layout.close('dev')
  expect(layout.active).toBe('test')
  expect(layout.panes[0].weight).toBe(1)
})

it('focuses a neighbor after removal and handles removing the last command', () => {
  const layout = new PaneLayout()
  layout.open('dev')
  layout.open('share', true)
  layout.close('share')
  expect(layout.active).toBe('dev')
  layout.close('dev')
  expect(layout.active).toBe('')
  layout.open('new')
  expect(layout.panes.map((p) => p.id)).toEqual(['new'])
})

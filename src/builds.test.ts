import { expect, it } from 'vitest'
import {
  allProjectsSize,
  outputGroups,
  sidebarSizeLabel,
  cleanupPlan,
  type BuildOutput,
  type Usage,
} from './builds'

const artifacts: BuildOutput = {
  kind: 'artifacts',
  inProject: true,
  path: 'project/target',
  bytes: 17_000_000_000,
  blocked: null,
}
const external: BuildOutput = {
  kind: 'intermediate',
  inProject: false,
  path: 'cache/rust',
  bytes: 224_100_000_000,
  blocked: 'Other projects may use this folder.',
}
function usage(...outputs: BuildOutput[]): Usage {
  return {
    project: 'test',
    includedInTotal: true,
    folders: [],
    projectBytes: 21_000_000_000,
    partial: false,
    live: true,
    outputs,
  }
}

it('shows the full project size independently of local and external build sizes', () => {
  const data = usage(external, artifacts)
  expect(sidebarSizeLabel(data)).toBe('21 GB')
  expect(cleanupPlan(data)).toEqual({ paths: [artifacts.path], size: '17 GB' })
  expect(outputGroups(data)).toEqual([
    { name: 'Rust builds in this project', outputs: [artifacts] },
    { name: 'External Rust builds · excluded from project size', outputs: [external] },
  ])
})

it('keeps compiled artifacts above local intermediates even if read-only', () => {
  const intermediate = { ...external, path: 'project/cache', inProject: true, blocked: null }
  const locked = { ...artifacts, blocked: 'Folder in use' }
  const data = usage(intermediate, locked)
  expect(outputGroups(data)).toEqual([
    { name: 'Rust builds in this project', outputs: [locked, intermediate] },
  ])
  expect(data.outputs).toEqual([intermediate, locked])
})
it('shows project size with external-only builds and without Rust', () => {
  expect(sidebarSizeLabel(usage(external))).toBe('21 GB')
  expect(sidebarSizeLabel(usage())).toBe('21 GB')
  expect(sidebarSizeLabel({ ...usage(), projectBytes: 0 })).toBe('0 B')
  expect(sidebarSizeLabel({ ...usage(), projectBytes: null })).toBe('Unavailable')
  expect(sidebarSizeLabel({ ...usage(), partial: true })).toBe('≥ 21 GB')
})

it('only includes verified, nonempty local Rust targets in one cleanup', () => {
  const data = usage(
    artifacts,
    { ...artifacts, kind: 'combined', path: 'engine/target', bytes: 1_000_000_000 },
    { ...artifacts, path: 'busy/target', blocked: 'Folder in use' },
    { ...artifacts, path: 'empty/target', bytes: 0 },
    { ...artifacts, kind: 'unverified' },
    { ...artifacts, kind: 'intermediate' },
    { ...artifacts, inProject: false },
    external,
  )
  expect(cleanupPlan(data)).toEqual({ paths: [artifacts.path, 'engine/target'], size: '18 GB' })
})

it('totals all measured roots once and flags incomplete scans', () => {
  const projects = ['app', 'nested', 'web'].map((id) => ({ id, path: id, commands: [] }))
  const sizes = new Map<string, Usage>([
    ['app', usage(external)],
    ['nested', { ...usage(), includedInTotal: false }],
  ])
  expect(allProjectsSize(projects, sizes)).toBe('Scanning…')
  sizes.set('web', { ...usage(), projectBytes: 2_000_000_000 })
  expect(allProjectsSize(projects, sizes)).toBe('23 GB')
  sizes.set('web', { ...usage(), partial: true })
  expect(allProjectsSize(projects, sizes)).toBe('≥ 42 GB')
  sizes.set('web', { ...usage(), projectBytes: null })
  expect(allProjectsSize(projects, sizes)).toBe('≥ 21 GB')
  sizes.set('app', { ...usage(), projectBytes: null })
  expect(allProjectsSize(projects, sizes)).toBe('Unavailable')
})

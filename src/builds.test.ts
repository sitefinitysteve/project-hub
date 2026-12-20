import { expect, it } from 'vitest'
import { outputGroups, sidebarSizeLabel, total, type BuildOutput, type Usage } from './builds'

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
  return { project: 'test', live: true, outputs }
}

it('shows local size in the sidebar and counts external output only in the combined total', () => {
  const data = usage(external, artifacts)
  expect(sidebarSizeLabel(data)).toBe('17 GB')
  expect(total(data)).toBe(new Intl.NumberFormat().format(241.1) + ' GB')
  expect(outputGroups(data)).toEqual([
    { name: 'This project', outputs: [artifacts] },
    { name: 'Other locations', outputs: [external] },
  ])
})

it('keeps compiled artifacts above local intermediates even if read-only', () => {
  const intermediate = { ...external, path: 'project/cache', inProject: true, blocked: null }
  const locked = { ...artifacts, blocked: 'Folder in use' }
  const data = usage(intermediate, locked)
  expect(outputGroups(data)).toEqual([{ name: 'This project', outputs: [locked, intermediate] }])
  expect(data.outputs).toEqual([intermediate, locked])
})
it('distinguishes an empty project folder from a project with only external storage', () => {
  expect(sidebarSizeLabel(usage({ ...artifacts, bytes: 0 }, external))).toBe('0 B')
  expect(sidebarSizeLabel(usage(external))).toBe('External')
  expect(outputGroups(usage(external))).toEqual([{ name: 'Other locations', outputs: [external] }])
})

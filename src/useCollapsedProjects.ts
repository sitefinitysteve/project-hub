import { observable, observe } from 'mobx'

const key = 'collapsedProjects'

export function loadCollapsedProjects(report: (error: unknown) => void) {
  const collapsed = observable.set<string>()
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(saved)) {
      for (const id of saved) if (typeof id === 'string') collapsed.add(id)
    }
  } catch (error) {
    report(error)
  }

  observe(collapsed, () => {
    try {
      localStorage.setItem(key, JSON.stringify([...collapsed]))
    } catch (error) {
      report(error)
    }
  })
  return collapsed
}

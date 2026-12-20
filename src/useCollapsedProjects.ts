import { shallowReactive, watch } from 'vue'

const key = 'collapsedProjects'

export function useCollapsedProjects(report: (error: unknown) => void) {
  const collapsed = shallowReactive(new Set<string>())
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(saved)) {
      for (const id of saved) if (typeof id === 'string') collapsed.add(id)
    }
  } catch (error) {
    report(error)
  }

  watch(collapsed, () => {
    try {
      localStorage.setItem(key, JSON.stringify([...collapsed]))
    } catch (error) {
      report(error)
    }
  })
  return collapsed
}

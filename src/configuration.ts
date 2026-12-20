import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { dependencyError, serviceError } from './services'
import type { Project } from './model'

export const diffModes = ['Unified', 'Split', 'Full File']
export const savedDiffView = () =>
  diffModes.find((m) => m === localStorage.getItem('view')) || 'Unified'
export const minSidebar = 218
export const maxSidebar = 390

interface Backup {
  projects: Project[]
  sidebarWidth: number
  diffView: string
  hardwareAcceleration: boolean
}

export function exportConfiguration(
  projects: Project[],
  sidebarWidth: number,
  hardwareAcceleration: boolean,
) {
  return invoke<boolean>('export_configuration', {
    projects,
    sidebarWidth,
    diffView: savedDiffView(),
    hardwareAcceleration,
  })
}

function count(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's')
}

interface ImportResult {
  projects: Project[]
  sidebarWidth?: number
  hardwareAcceleration?: boolean
  warning?: string
}

export async function importConfiguration(): Promise<ImportResult | undefined> {
  const file = await invoke<Backup | Project[] | null>('import_configuration')
  if (!file) return
  const legacy = Array.isArray(file)
  if (
    !legacy &&
    (!diffModes.includes(file.diffView) ||
      file.sidebarWidth < minSidebar ||
      file.sidebarWidth > maxSidebar)
  )
    throw new Error('Invalid display settings in this configuration.')

  const projects = legacy ? file : file.projects
  for (const project of projects) {
    for (const command of project.commands) {
      const problem = serviceError(command) || dependencyError(command, project.commands)
      if (problem) throw new Error(command.name + ' — ' + problem)
    }
  }
  const commands = projects.flatMap((p) => p.commands)
  const automatic = commands.filter((c) => c.autoStart).length
  const message = [
    `Replace your current list with ${count(projects.length, 'project')} and ${count(commands.length, 'command')}?`,
    legacy ? '' : 'This also replaces your display preferences.',
    'Project files stay in place. Imported commands stay stopped.',
    automatic
      ? `Only import a file you trust. ${count(automatic, 'command')} will start automatically next time Project Hub opens.`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  if (
    !(await confirm(message, {
      title: 'Import Configuration',
      kind: 'warning',
      okLabel: 'Replace Configuration',
    }))
  )
    return

  await invoke('save', { projects })
  if (legacy) return { projects }
  try {
    localStorage.setItem('sidebar', String(file.sidebarWidth))
    localStorage.setItem('view', file.diffView)
    localStorage.setItem('hardwareAcceleration', String(file.hardwareAcceleration))
  } catch {
    // The project file was already committed. Keep the sidebar in sync with it.
    return { projects, warning: 'Projects imported. Some display preferences could not be saved.' }
  }
  return file
}

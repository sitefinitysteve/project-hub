import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { CheckMenuItem, Menu, type SubmenuOptions } from '@tauri-apps/api/menu'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open, confirm } from '@tauri-apps/plugin-dialog'

import { observable, computed, runInAction } from 'mobx'
import { createRef } from 'react'
import { flushSync } from 'react-dom'
import {
  basename,
  title,
  type CommandSpec,
  type InstalledEditor,
  type Project,
  type Manifest,
} from './model'
import { exportConfiguration, importConfiguration, minSidebar, maxSidebar } from './configuration'
import { sessions, Session } from './sessions'
import { createUpdates, startCommands } from './updates'
import { reordered, sidebarItems } from './projectOrder'
import { createSidebarChanges } from './useSidebarChanges'
import { loadCollapsedProjects } from './useCollapsedProjects'
import { PaneLayout } from './panes'
import { createTestMonitor } from './testMonitor'
import { createBuilds } from './builds'
import { accessKey, configureBridge } from './agents'

export interface ProjectView {
  refresh: () => void
  fileEditor?: { canLeave: () => Promise<boolean>; save: () => Promise<void> } | null
}
type EditorState = {
  project: Project
  mode: 'edit' | 'rename' | 'import' | 'apps'
  command?: CommandSpec
  initial?: Manifest[]
}
type Popup = { project: Project; command?: CommandSpec; x: number; y: number }
export const windows = navigator.userAgent.includes('Windows')
export const mod = windows ? 'Ctrl+' : '⌘'
export const updatesEnabled = import.meta.env.PROD

export function createWorkspace() {
  const projectView = createRef<ProjectView>()
  const reorderDone = createRef<HTMLButtonElement>()
  const win = getCurrentWindow()
  const updates = createUpdates()
  const { checkForUpdates, installUpdate } = updates
  const state = observable(
    {
      version: '',
      view: 'changes' as 'changes' | 'explorer' | 'tests',
      projects: [] as Project[],
      filter: '',
      selected: '',
      error: '',
      loaded: null as boolean | null,
      about: false,
      dragging: false,
      cleaning: false,
      agentsOpen: false,
      contextId: '',
      transferring: false,
      reordering: false,
      editor: undefined as EditorState | undefined,
      menu: undefined as Popup | undefined,
      editors: [] as InstalledEditor[],
      sidebarSize: Number(localStorage.getItem('sidebar')) || 274,
      hardwareAcceleration: localStorage.getItem('hardwareAcceleration') !== 'false',
    },
    { projects: observable },
    { deep: false },
  )
  const tests = createTestMonitor(() => state.projects, report)
  const builds = createBuilds(
    () => state.projects,
    report,
    (changed) => {
      if (!command.get() && project.get()?.id === changed.id) projectView.current?.refresh()
      sidebar.refreshPath(changed.path)
    },
  )
  const icons = observable.map<string, string>()
  const layouts = observable.map<string, PaneLayout>()
  let accelerationItem: CheckMenuItem
  let timer: number
  const queue: { p: Project; initial: Manifest[] }[] = []
  const collapsed = loadCollapsedProjects(report)
  const dialogOpen = computed(
    () =>
      state.editor ||
      state.about ||
      builds.state.selectedId ||
      state.agentsOpen ||
      tests.dialog.id ||
      state.contextId ||
      updates.state.installing,
  )
  function copiedContext() {
    state.contextId = ''
    report('Context copied.')
  }
  function connectAgents() {
    state.agentsOpen = false
    return configureBridge(
      () => state.projects,
      () =>
        !!dialogOpen.get() || closing || removing || state.transferring || adding || !state.loaded,
    ).catch(report)
  }
  const project = computed(() =>
    state.projects.find(
      (p) => p.id === state.selected || p.commands.some((c) => c.id === state.selected),
    ),
  )
  const command = computed(() => project.get()?.commands.find((c) => c.id === state.selected))
  const session = computed(() => sessions.get(state.selected))
  const orderedProjects = computed(() =>
    state.projects.map((p, i) => ({ p, i, rows: sidebarItems(p) })),
  )
  const commands = computed(() =>
    orderedProjects.get().flatMap(({ rows }) => rows.flatMap((item) => item.command ?? [])),
  )
  const running = computed(() => Array.from(sessions.values()).filter((s) => s.active))
  const activeProjects = computed(() => new Set(running.get().map((s) => s.project.id)))
  const layout = computed(() => project.get() && layouts.get(project.get()!.id))
  const matches = (s: string) => s.toLowerCase().includes(state.filter.toLowerCase())
  const visible = computed(() =>
    orderedProjects
      .get()
      .map(({ p, i, rows }) => {
        const all = state.reordering || matches(title(p)) || matches(basename(p.path))
        const items = rows.filter(
          ({ command: c }) => all || !c || matches(c.name) || matches(c.script),
        )
        const expanded = !state.reordering && (!!state.filter || !collapsed.has(p.id))
        return { p, i, items, expanded, show: all || items.some((item) => item.command) }
      })
      .filter((r) => r.show),
  )
  const sidebar = createSidebarChanges(
    () =>
      visible
        .get()
        .filter((row) => row.expanded)
        .map(({ p }) => p.path),
    () => (!command.get() && state.view === 'changes' ? project.get()?.path : undefined),
  )
  function report(e: unknown) {
    state.error = String(e)
    clearTimeout(timer)
    timer = window.setTimeout(() => (state.error = ''), 6500)
  }
  function activate(p: Project, id?: string, beside = false) {
    state.reordering = false
    if (!layouts.has(p.id)) layouts.set(p.id, new PaneLayout())
    const group = layouts.get(p.id)!
    state.view = 'changes'
    state.selected = id || group.active || p.commands[0]?.id || p.id
    if (state.selected !== p.id) group.open(state.selected, beside)
  }
  async function select(
    p: Project,
    id?: string,
    beside = false,
    view: typeof state.view = 'changes',
  ) {
    if (projectView.current?.fileEditor && !(await projectView.current?.fileEditor.canLeave()))
      return false
    activate(p, id, beside)
    state.view = view
    collapsed.delete(p.id)
    return true
  }
  function toggleProject(id: string) {
    if (state.filter) return
    if (collapsed.has(id)) collapsed.delete(id)
    else collapsed.add(id)
  }
  function explore(p: Project) {
    if (state.view === 'explorer' && project.get() === p) return
    void select(p, p.id, false, 'explorer')
  }
  function focusPane(id: string) {
    const group = layout.get()
    if (state.selected === id || !group?.has(id)) return
    group.active = id
    state.selected = id
  }
  function closePane(id: string) {
    const p = project.get()!
    const group = layout.get()!
    group.close(id)
    // Closing the last pane falls back to the project's Changes view.
    state.selected = group.active || p.id
    if (!group.active) state.view = 'changes'
  }
  function setup(p: Project) {
    void invoke<string | null>('icon', { path: p.path, custom: p.iconPath || null })
      .then((image) => {
        if (state.projects.includes(p)) icons.set(p.id, image || '')
      })
      .catch(report)
    for (const c of p.commands) {
      if (!sessions.has(c.id)) sessions.set(c.id, new Session(p, c, report))
    }
  }
  function showProjects(next: Project[]) {
    state.projects = next
    state.projects.forEach(setup)
    if (state.projects[0]) activate(state.projects[0])
  }
  async function transfer(action: 'import' | 'export') {
    if (state.transferring || saving || state.loaded === null) return
    if (action === 'export' && !state.loaded)
      return report('Cannot export because the current settings could not be loaded.')
    if (dialogOpen.get()) return report('Close the open dialog first.')
    if (adding) return report('Wait for Project Hub to finish adding folders.')
    if (action === 'import' && running.get().length)
      return report('Stop running commands before importing a configuration.')
    state.menu = undefined
    state.transferring = true
    try {
      if (action === 'export') {
        if (
          await exportConfiguration(state.projects, state.sidebarSize, state.hardwareAcceleration)
        )
          report('Configuration exported.')
        return
      }
      if (projectView.current?.fileEditor && !(await projectView.current?.fileEditor.canLeave()))
        return
      const next = await importConfiguration()
      if (!next) return
      state.reordering = false

      // Unmount old panes and Changes even if the backup reuses the same IDs.
      flushSync(() => {
        state.selected = ''
      })
      sessions.forEach((s) => s.dispose())
      sessions.clear()
      layouts.clear()
      collapsed.clear()
      icons.clear()
      queue.length = 0
      state.filter = ''
      state.sidebarSize = next.sidebarWidth ?? state.sidebarSize
      if (next.hardwareAcceleration !== undefined) {
        state.hardwareAcceleration = next.hardwareAcceleration
        void accelerationItem.setChecked(state.hardwareAcceleration).catch(report)
      }
      for (const p of [...state.projects, ...next.projects]) localStorage.removeItem(accessKey(p))
      showProjects(next.projects)
      await connectAgents()
      state.loaded = true
      report(next.warning || 'Configuration imported.')
    } catch (e) {
      report(e)
    } finally {
      state.transferring = false
    }
  }
  let saving = false
  async function save(next: Project[]) {
    if (!state.loaded || saving) return false
    saving = true
    try {
      await invoke('save', { projects: next })
      return true
    } catch (e) {
      report(e)
      return false
    } finally {
      saving = false
    }
  }
  function startReordering() {
    if (!state.loaded || state.transferring || dialogOpen.get() || adding || removing || closing)
      return
    if (state.projects.length < 2) return report('Add at least two projects to reorder them.')
    state.menu = undefined
    state.reordering = true
    requestAnimationFrame(() => reorderDone.current?.focus())
  }
  const canArrange = computed(
    () => !!state.loaded && !state.transferring && !dialogOpen.get() && !state.dragging,
  )
  const canReorder = computed(
    () => state.reordering && state.projects.length > 1 && canArrange.get(),
  )
  const canReorderItems = computed(() => !state.filter && !state.reordering && canArrange.get())

  async function moveProject(from: number, to: number, handle?: HTMLElement) {
    if (!canReorder.get() || adding || removing || closing) return
    const next = reordered(state.projects, from, to)
    if (next === state.projects || !(await save(next))) return
    flushSync(() => {
      state.projects = next
    })
    handle?.focus({ preventScroll: true })
    handle?.scrollIntoView({ block: 'nearest' })
  }
  async function moveItem(
    p: Project,
    visibleIds: string[],
    from: number,
    to: number,
    handle?: HTMLElement,
  ) {
    if (!canReorderItems.get() || adding || removing || closing) return
    const moved = reordered(visibleIds, from, to)
    if (moved === visibleIds) return
    // Only replace visible slots, so hidden rows keep their saved positions.
    const replacements = new Map(visibleIds.map((id, index) => [id, moved[index]]))
    const sidebarOrder = sidebarItems(p).map(({ id }) => replacements.get(id) ?? id)
    const next = state.projects.map((item) => (item === p ? { ...p, sidebarOrder } : item))
    if (!(await save(next))) return
    flushSync(() => {
      p.sidebarOrder = sidebarOrder
    })
    handle?.focus({ preventScroll: true })
    handle?.scrollIntoView({ block: 'nearest' })
  }
  function nextImport() {
    const job = queue.shift()
    state.editor = job ? { project: job.p, mode: 'import', initial: job.initial } : undefined
  }
  let adding = false
  async function add(paths?: string[]) {
    if (adding || saving || state.transferring || dialogOpen.get() || !state.loaded) return
    adding = true
    try {
      await addFolders(paths)
    } finally {
      adding = false
    }
  }
  async function addFolders(paths?: string[]) {
    const input = paths || (await open({ directory: true, multiple: true }))
    if (!input?.length) return
    const folders = await invoke<string[]>('folders', { paths: input })
    if (!folders.length) {
      report('Choose a project folder.')
      return
    }
    const next = [...state.projects],
      fresh: Project[] = []
    const key = (p: string) => (windows ? p.toLowerCase() : p)
    for (const path of folders) {
      if (next.some((p) => key(p.path) === key(path))) continue
      const p = { id: crypto.randomUUID(), path, commands: [] }
      fresh.push(p)
      next.push(p)
    }
    if (!(await save(next))) return
    state.projects = next
    state.filter = ''
    select(state.projects.find((p) => key(p.path) === key(folders[0]))!)
    const discovered = await Promise.all(
      fresh.map(async (item) => {
        const p = state.projects.find((x) => x.id === item.id)!
        setup(p)
        const initial = await invoke<Manifest[]>('discover', { path: p.path })
        return { p, initial }
      }),
    )
    for (const { p, initial } of discovered) {
      if (initial.length) queue.push({ p, initial })
    }
    if (!state.editor) nextImport()
  }
  async function update(p: Project, patch: Partial<Project>) {
    if (patch.commands && p.sidebarOrder?.length) {
      patch = { ...patch, sidebarOrder: sidebarItems({ ...p, ...patch }).map((item) => item.id) }
    }
    const next = { ...p, ...patch }
    if (!(await save(state.projects.map((item) => (item.id === p.id ? next : item))))) return
    const changed = patch.commands?.find((c) => !p.commands.includes(c))
    if (patch.commands)
      for (const c of p.commands) {
        if (!patch.commands.includes(c)) {
          if (!patch.commands.some((item) => item.id === c.id)) layouts.get(p.id)?.close(c.id)
          sessions.get(c.id)?.dispose()
          sessions.delete(c.id)
        }
      }
    Object.assign(p, patch)
    if ('testMonitor' in patch) {
      tests.dialog.id = ''
      if (!patch.testMonitor?.disabled) collapsed.delete(p.id)
      else if (state.selected === p.id && state.view === 'tests') state.view = 'changes'
      return
    }
    setup(p)
    state.filter = ''
    if (changed) select(p, changed.id)
    if (state.selected && !project.get()) select(p)
    nextImport()
  }
  async function remove(p: Project, c?: CommandSpec) {
    if (removing) return
    removing = true
    try {
      await removeFromList(p, c)
    } finally {
      removing = false
    }
  }
  async function removeFromList(p: Project, c?: CommandSpec) {
    const dependent = c && p.commands.find((item) => item.dependencies?.includes(c.id))
    if (dependent) return report('Remove the dependency from ' + dependent.name + ' first.')
    if ((c ? [c] : p.commands).some((cmd) => sessions.get(cmd.id)?.active)) {
      report('Stop running commands before removing them.')
      return
    }
    if (
      !(await confirm(
        'Only the saved ' +
          (c ? 'command and output' : 'project and its commands') +
          ' will be removed from Project Hub. Your folders and files stay in place.',
        {
          title: 'Remove ' + (c?.name || title(p)) + ' from the list?',
          kind: 'warning',
          okLabel: 'Remove from List',
        },
      ))
    )
      return
    if (c) {
      await update(p, { commands: p.commands.filter((item) => item.id !== c.id) })
      return
    }
    if (
      project.get() === p &&
      projectView.current?.fileEditor &&
      !(await projectView.current?.fileEditor.canLeave())
    )
      return
    const next = state.projects.filter((item) => item.id !== p.id)
    if (!(await save(next))) return
    for (const item of p.commands) {
      sessions.get(item.id)?.dispose()
      sessions.delete(item.id)
    }
    localStorage.removeItem(accessKey(p))
    collapsed.delete(p.id)
    layouts.delete(p.id)
    state.projects = next
    void connectAgents()
    if (!project.get()) {
      if (next.length) activate(next[0])
      else state.selected = ''
    }
  }
  async function chooseIcon(p: Project) {
    const path = await open({
      filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'ico', 'svg', 'webp', 'gif'] }],
    })
    if (path) await update(p, { iconPath: path })
  }
  function findEditors() {
    void invoke<InstalledEditor[]>('installed_editors')
      .then((found) => {
        state.editors = found ?? []
      })
      .catch(report)
  }
  function popup(e: React.MouseEvent, p: Project, c?: CommandSpec) {
    // Pick up editors installed or removed since the last time.
    if (!c) findEditors()
    state.menu = {
      project: p,
      command: c,
      x: Math.min(e.clientX, innerWidth - 260),
      y: Math.min(e.clientY, innerHeight - (c ? 270 : 470)),
    }
  }
  async function run(id = state.selected, restart = false) {
    const s = sessions.get(id)
    if (!s) return
    if (!(await select(s.project, id))) return
    if (s.active) s.stop(restart)
    else void s.start()
  }
  function resizePanes(e: React.PointerEvent, index: number) {
    const divider = e.currentTarget as HTMLElement
    const panes = layout.get()!.panes
    const left = panes[index - 1],
      right = panes[index]
    const prevEl = divider.previousElementSibling as HTMLElement
    const nextEl = divider.nextElementSibling as HTMLElement
    const start = prevEl.getBoundingClientRect().width
    const total = start + nextEl.getBoundingClientRect().width
    const minimum = parseFloat(getComputedStyle(prevEl).minWidth)
    const weight = left.weight + right.weight
    let leftWeight = left.weight
    let rightWeight = right.weight
    divider.setPointerCapture(e.pointerId)
    divider.onpointermove = (event) => {
      const width = Math.max(minimum, Math.min(total - minimum, start + event.clientX - e.clientX))
      leftWeight = (weight * width) / total
      rightWeight = weight - leftWeight
      prevEl.style.flexGrow = String(leftWeight)
      nextEl.style.flexGrow = String(rightWeight)
    }
    divider.onlostpointercapture = () => {
      divider.onpointermove = null
      runInAction(() => {
        left.weight = leftWeight
        right.weight = rightWeight
      })
    }
  }
  function resizeSidebar(e: React.PointerEvent) {
    const target = e.currentTarget as HTMLElement
    const shell = target.parentElement
    let width = state.sidebarSize
    target.setPointerCapture(e.pointerId)
    target.onpointermove = (event) => {
      width = Math.max(minSidebar, Math.min(maxSidebar, innerWidth - 600, event.clientX))
      shell?.style.setProperty('--sidebar', width + 'px')
      if (width < 260 !== state.sidebarSize < 260) state.sidebarSize = width
    }
    target.onlostpointercapture = () => {
      target.onpointermove = null
      state.sidebarSize = width
      localStorage.setItem('sidebar', String(width))
    }
  }
  function shortcut(e: KeyboardEvent) {
    if (state.transferring || updates.state.installing) return
    if (e.key === 'Escape') {
      if (state.cleaning) return
      if (state.reordering && !dialogOpen.get()) {
        state.reordering = false
        e.preventDefault()
        e.stopPropagation()
        return
      }
      builds.state.selectedId = ''
      state.menu = undefined
      state.about = false
      state.agentsOpen = false
      tests.dialog.id = ''
      state.contextId = ''
      if (state.editor) nextImport()
      return
    }
    if (!(windows ? e.ctrlKey : e.metaKey) || dialogOpen.get()) return
    const key = e.key.toLowerCase()
    const p = project.get()
    if (key === 's' && projectView.current?.fileEditor) void projectView.current?.fileEditor.save()
    else if (key === 'o') void add()
    else if (key === 'n' && p) state.editor = { project: p, mode: 'edit' }
    else if (key === 'i' && p && e.shiftKey) state.editor = { project: p, mode: 'import' }
    else if (key === 'e' && p && e.shiftKey) explore(p)
    else if (key === 'g' && p && e.shiftKey) select(p, p.id)
    else if (key === 'r') {
      if (command.get()) run(state.selected, e.shiftKey)
      else projectView.current?.refresh()
    } else if (key === 'k') session.get()?.clear()
    else if (/^[1-9]$/.test(key) && commands.get()[+key - 1]) {
      state.filter = ''
      const id = commands.get()[+key - 1].id
      select(sessions.get(id)!.project, id)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  let removing = false
  let closing = false
  async function stopCommands() {
    running.get().forEach((s) => s.stop())
    for (let n = 0; n < 35 && running.get().length; n++)
      await new Promise((r) => setTimeout(r, 100))
  }
  function showAbout() {
    if (dialogOpen.get() || state.transferring || adding || removing || closing) return
    state.about = true
  }
  const updateLabel = computed(
    () => `Update to ${updates.state.available?.version} and restart Project Hub`,
  )
  async function updateAndRestart() {
    if (closing || adding || removing || state.transferring || state.loaded === null) return
    if (dialogOpen.get() && !state.about) return
    if (projectView.current?.fileEditor && !(await projectView.current?.fileEditor.canLeave()))
      return
    await installUpdate(
      async () =>
        !running.get().length ||
        confirm(
          'Project Hub will stop running commands after the download and start them again after the update. Each command starts in a fresh terminal.',
          { title: 'Update Project Hub', okLabel: 'Update and Restart' },
        ),
      stopCommands,
    )
    if (!state.about && !updates.state.available) report(updates.state.status)
  }
  async function closeApp() {
    if (updates.state.installing) return report('Wait for the update to finish.')
    if (state.cleaning) return report('Wait for cleanup to finish.')
    if (closing) return
    closing = true
    if (projectView.current?.fileEditor && !(await projectView.current?.fileEditor.canLeave())) {
      closing = false
      return
    }
    if (running.get().length) {
      if (
        !(await confirm('Stop all running commands and quit Project Hub?', {
          title: 'Quit Project Hub',
          okLabel: 'Stop and Quit',
        }))
      ) {
        closing = false
        return
      }
      await stopCommands()
    }
    await win.destroy()
  }
  function mount() {
    const events = new AbortController()
    const stopBuilds = builds.watchBuilds()
    const stopSidebar = sidebar.start()
    const stopTests = tests.start()
    const cleanup: (() => void)[] = []
    let updateTimer: number | undefined
    findEditors()
    void getVersion()
      .then((value) => {
        state.version = value
      })
      .catch(report)
    async function start() {
      // Begin loading saved projects immediately while window/menu IPC initializes.
      const savedPromise = invoke<Project[]>('load').then(
        (value) => ({ ok: true as const, value }),
        (error) => ({ ok: false as const, error }),
      )
      if (updatesEnabled) {
        void checkForUpdates()
        updateTimer = window.setInterval(checkForUpdates, 6 * 60 * 60 * 1000)
      }
      document.addEventListener('keydown', shortcut, { capture: true, signal: events.signal })
      window.addEventListener('error', (e) => report(e.message), { signal: events.signal })
      window.addEventListener('unhandledrejection', (e) => report(e.reason), {
        signal: events.signal,
      })
      const offClose = await win.onCloseRequested((e) => {
        e.preventDefault()
        void closeApp()
      })
      if (events.signal.aborted) return offClose()
      cleanup.push(offClose)
      const file: SubmenuOptions = {
        text: 'File',
        items: [
          { text: 'Add Project…', accelerator: 'CmdOrCtrl+O', action: () => void add() },
          {
            text: 'Add Command…',
            accelerator: 'CmdOrCtrl+N',
            action: () => {
              if (project.get() && !dialogOpen.get() && !state.transferring)
                state.editor = { project: project.get()!, mode: 'edit' }
            },
          },
          { text: 'Reorder Projects', action: startReordering },
          { item: 'Separator' },
          { text: 'Import Configuration…', action: () => void transfer('import') },
          { text: 'Export Configuration…', action: () => void transfer('export') },
          { item: 'Separator' },
          { item: 'CloseWindow' },
        ],
      }
      accelerationItem = await CheckMenuItem.new({
        text: 'Hardware Acceleration',
        checked: state.hardwareAcceleration,
        action: () => {
          state.hardwareAcceleration = !state.hardwareAcceleration
          localStorage.setItem('hardwareAcceleration', String(state.hardwareAcceleration))
        },
      })
      const aboutMenu = { text: 'About Project Hub', action: showAbout }
      const updateMenu = {
        text: 'Check for Updates…',
        enabled: updatesEnabled,
        action: () => {
          showAbout()
          if (state.about) void checkForUpdates()
        },
      }
      const settings: SubmenuOptions = {
        text: 'Settings',
        items: [
          accelerationItem,
          {
            text: 'AI Agents…',
            action: () => {
              if (!dialogOpen.get() && state.loaded && !state.transferring) state.agentsOpen = true
            },
          },
          ...(windows ? [aboutMenu, updateMenu] : []),
        ],
      }
      if (windows) {
        const menu = await Menu.new({ items: [file, settings] })
        await menu.setAsWindowMenu(win)
      } else {
        const menu = await Menu.new({
          items: [
            {
              text: 'Project Hub',
              items: [
                aboutMenu,
                updateMenu,
                { item: 'Separator' },
                { item: 'Hide' },
                { item: 'HideOthers' },
                { item: 'ShowAll' },
                { item: 'Separator' },
                { text: 'Quit Project Hub', accelerator: 'Cmd+Q', action: () => void closeApp() },
              ],
            },
            file,
            {
              text: 'Edit',
              items: [
                { item: 'Undo' },
                { item: 'Redo' },
                { item: 'Separator' },
                { item: 'Cut' },
                { item: 'Copy' },
                { item: 'Paste' },
                { item: 'SelectAll' },
              ],
            },
            settings,
            {
              text: 'Window',
              items: [{ item: 'Minimize' }, { item: 'Zoom' }, { item: 'Fullscreen' }],
            },
          ],
        })
        await menu.setAsAppMenu()
      }
      const offDrop = await win.onDragDropEvent((e) => {
        state.dragging = e.payload.type === 'over' || e.payload.type === 'enter'
        if (e.payload.type === 'drop') void add(e.payload.paths)
      })
      try {
        if (events.signal.aborted) return offDrop()
        cleanup.push(offDrop)
        const loadedResult = await savedPromise
        if (events.signal.aborted) return
        if (!loadedResult.ok) throw loadedResult.error
        const saved = loadedResult.value
        const resume = await invoke<string[] | null>('take_update_session').catch((error) => {
          report('Could not restore commands after update. ' + String(error))
          return null
        })
        if (events.signal.aborted) return
        runInAction(() => {
          showProjects(saved)
          state.loaded = true
        })

        startCommands(resume)
        await connectAgents()
      } catch (e) {
        state.loaded = false
        state.error = String(e)
      }
    }
    void start().catch(report)
    return () => {
      events.abort()
      stopBuilds()
      stopSidebar()
      stopTests()
      clearTimeout(timer)
      window.clearInterval(updateTimer)
      for (const off of cleanup) off()
    }
  }

  return {
    mount,
    state,
    updates,
    builds,
    tests,
    showTests(p: Project) {
      collapsed.delete(p.id)
      tests.setVisible(p.id, true)
    },
    sidebar,
    projectView,
    reorderDone,
    icons,
    copiedContext,
    connectAgents,
    toggleProject,
    popup,
    moveProject,
    moveItem,
    run,
    select,
    focusPane,
    closePane,
    add,
    update,
    nextImport,
    explore,
    report,
    chooseIcon,
    remove,
    resizePanes,
    resizeSidebar,
    startReordering,
    updateAndRestart,
    project,
    command,
    session,
    commands,
    running,
    activeProjects,
    layout,
    visible,
    canReorder,
    canReorderItems,
    updateLabel,
    dialogOpen,
  }
}

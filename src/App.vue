<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  nextTick,
  useTemplateRef,
  defineAsyncComponent,
} from 'vue'
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { CheckMenuItem, Menu, type SubmenuOptions } from '@tauri-apps/api/menu'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open, confirm } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  HardDrive,
  Copy,
  ChevronRight,
  ChevronDown,
  Folder,
  FolderPlus,
  FolderOpen,
  CodeXml,
  Settings2,
  Search,
  Ellipsis,
  Plus,
  GitBranch,
  Files,
  GripVertical,
  Play,
  Square,
  Columns2,
  RotateCw,
  Eraser,
  SquarePen,
  Download,
  Image,
  Trash2,
  CircleArrowUp,
  Globe,
  ExternalLink,
  X,
  TextCursorInput,
} from '@lucide/vue'
import {
  appName,
  appTargets,
  basename,
  title,
  type CommandSpec,
  type Project,
  type Manifest,
} from './model'
import { exportConfiguration, importConfiguration, minSidebar, maxSidebar } from './configuration'
import { sessions, Session } from './sessions'
import { useUpdates } from './updates'
import { reordered, useProjectOrder } from './projectOrder'
import SidebarChanges from './SidebarChanges.vue'
import { useSidebarChanges } from './useSidebarChanges'
import { useCollapsedProjects } from './useCollapsedProjects'
import { PaneLayout } from './panes'
import CommandPane from './CommandPane.vue'
import Editor from './Editor.vue'
import OpenInSettings from './OpenInSettings.vue'
import BuildStorage from './BuildStorage.vue'
import { useBuilds, sidebarSizeLabel, total } from './builds'
import AgentSettings from './AgentSettings.vue'
import ContextPreview from './ContextPreview.vue'
import { accessKey, configureBridge } from './agents'
import logo from '../src-tauri/icons/128x128@2x.png'
const Changes = defineAsyncComponent(() => import('./Changes.vue'))
const Explorer = defineAsyncComponent(() => import('./Explorer.vue'))
const projectView = ref<{
  refresh: () => void
  fileEditor?: { canLeave: () => Promise<boolean>; save: () => Promise<void> }
}>()
const fileEditor = computed(() => projectView.value?.fileEditor)
const exploring = shallowRef(false)
const win = getCurrentWindow()
const updatesEnabled = import.meta.env.PROD
const {
  available,
  checking,
  installing,
  installed,
  status: updateStatus,
  checkForUpdates,
  installUpdate,
} = useUpdates()
const version = ref('')
void getVersion().then((value) => (version.value = value))
const windows = navigator.userAgent.includes('Windows')
const mod = windows ? 'Ctrl+' : '⌘'
const projects = ref<Project[]>([]),
  filter = ref(''),
  selected = ref(''),
  error = ref(''),
  loaded = shallowRef<boolean | null>(null),
  about = ref(false),
  dragging = ref(false)
const cleaning = shallowRef(false)
const {
  usage,
  selectedId: buildId,
  refreshing: refreshingBuilds,
  selected: buildProject,
  refresh: refreshBuilds,
} = useBuilds(projects, report)
const agentsOpen = shallowRef(false)
const contextId = shallowRef('')
const dialogOpen = computed(
  () =>
    editor.value ||
    about.value ||
    buildId.value ||
    agentsOpen.value ||
    contextId.value ||
    installing.value,
)
function copiedContext() {
  contextId.value = ''
  report('Context copied.')
}
function connectAgents() {
  agentsOpen.value = false
  return configureBridge(
    () => projects.value,
    () =>
      !!dialogOpen.value || closing || removing || transferring.value || adding || !loaded.value,
  ).catch(report)
}
const transferring = shallowRef(false)
const icons = reactive(new Map<string, string>())
const reordering = shallowRef(false)
const reorderDone = useTemplateRef<HTMLButtonElement>('reorderDone')
const colors = ['#60c7ee', '#ae95fa', '#f3ab61', '#60d6ac', '#ec79b4']
const project = computed(() =>
  projects.value.find(
    (p) => p.id === selected.value || p.commands.some((c) => c.id === selected.value),
  ),
)
const command = computed(() => project.value?.commands.find((c) => c.id === selected.value))
const session = computed(() => sessions.get(selected.value))
const commands = computed(() => projects.value.flatMap((p) => p.commands))
const running = computed(() => Array.from(sessions.values()).filter((s) => s.active))
const activeProjects = computed(() => new Set(running.value.map((s) => s.project.id)))
const layouts = reactive(new Map<string, PaneLayout>())
const layout = computed(() => project.value && layouts.get(project.value.id))
const editor = ref<{
  project: Project
  mode: 'edit' | 'rename' | 'import' | 'apps'
  command?: CommandSpec
  initial?: Manifest[]
}>()
const menu = ref<{ project: Project; command?: CommandSpec; x: number; y: number }>()
const sidebarSize = ref(Number(localStorage.getItem('sidebar')) || 274)
let accelerationItem: CheckMenuItem
const hardwareAcceleration = shallowRef(localStorage.getItem('hardwareAcceleration') !== 'false')
const queue: { p: Project; initial: Manifest[] }[] = []
let timer: number
const collapsed = useCollapsedProjects(report)
const matches = (s: string) => s.toLowerCase().includes(filter.value.toLowerCase())
const visible = computed(() =>
  projects.value
    .map((p, i) => {
      const all = reordering.value || matches(title(p)) || matches(basename(p.path))
      const items = p.commands.filter((c) => all || matches(c.name) || matches(c.script))
      const expanded = !reordering.value && (!!filter.value || !collapsed.has(p.id))
      return { p, i, items, expanded, show: all || items.length }
    })
    .filter((r) => r.show),
)
const { summaries, updateSummary, refreshPath } = useSidebarChanges(
  () => visible.value.filter((row) => row.expanded).map(({ p }) => p.path),
  () => (!command.value && !exploring.value ? project.value?.path : undefined),
)
function report(e: unknown) {
  error.value = String(e)
  clearTimeout(timer)
  timer = window.setTimeout(() => (error.value = ''), 6500)
}
function activate(p: Project, id?: string, beside = false) {
  reordering.value = false
  if (!layouts.has(p.id)) layouts.set(p.id, new PaneLayout())
  const group = layouts.get(p.id)!
  exploring.value = false
  selected.value = id || group.active || p.commands[0]?.id || p.id
  if (selected.value !== p.id) group.open(selected.value, beside)
}
async function select(p: Project, id?: string, beside = false, openExplorer = false) {
  if (fileEditor.value && !(await fileEditor.value.canLeave())) return false
  activate(p, id, beside)
  exploring.value = openExplorer
  collapsed.delete(p.id)
  return true
}
function toggleProject(id: string) {
  if (filter.value) return
  if (collapsed.has(id)) collapsed.delete(id)
  else collapsed.add(id)
}
function explore(p: Project) {
  if (exploring.value && project.value === p) return
  void select(p, p.id, false, true)
}
function focusPane(id: string) {
  const group = layout.value
  if (selected.value === id || !group?.has(id)) return
  group.active = id
  selected.value = id
}
function closePane(id: string) {
  const group = layout.value!
  group.close(id)
  selected.value = group.active
}
function setup(p: Project) {
  void invoke<string | null>('icon', { path: p.path, custom: p.iconPath || null })
    .then((image) => {
      if (projects.value.includes(p)) icons.set(p.id, image || '')
    })
    .catch(report)
  for (const c of p.commands) {
    if (!sessions.has(c.id)) sessions.set(c.id, new Session(p, c, report))
  }
}
function showProjects(next: Project[]) {
  projects.value = next
  projects.value.forEach(setup)
  if (projects.value[0]) activate(projects.value[0])
}
async function transfer(action: 'import' | 'export') {
  if (transferring.value || saving || loaded.value === null) return
  if (action === 'export' && !loaded.value)
    return report('Cannot export because the current settings could not be loaded.')
  if (dialogOpen.value) return report('Close the open dialog first.')
  if (adding) return report('Wait for Project Hub to finish adding folders.')
  if (action === 'import' && running.value.length)
    return report('Stop running commands before importing a configuration.')
  menu.value = undefined
  transferring.value = true
  try {
    if (action === 'export') {
      if (await exportConfiguration(projects.value, sidebarSize.value, hardwareAcceleration.value))
        report('Configuration exported.')
      return
    }
    if (fileEditor.value && !(await fileEditor.value.canLeave())) return
    const next = await importConfiguration()
    if (!next) return
    reordering.value = false

    // Unmount old panes and Changes even if the backup reuses the same IDs.
    selected.value = ''
    await nextTick()
    sessions.forEach((s) => s.dispose())
    sessions.clear()
    layouts.clear()
    collapsed.clear()
    icons.clear()
    queue.length = 0
    filter.value = ''
    sidebarSize.value = next.sidebarWidth ?? sidebarSize.value
    if (next.hardwareAcceleration !== undefined) {
      hardwareAcceleration.value = next.hardwareAcceleration
      void accelerationItem.setChecked(hardwareAcceleration.value).catch(report)
    }
    for (const p of [...projects.value, ...next.projects]) localStorage.removeItem(accessKey(p))
    showProjects(next.projects)
    await connectAgents()
    loaded.value = true
    report(next.warning || 'Configuration imported.')
  } catch (e) {
    report(e)
  } finally {
    transferring.value = false
  }
}
let saving = false
async function save(next: Project[]) {
  if (!loaded.value || saving) return false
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
  if (!loaded.value || transferring.value || dialogOpen.value || adding || removing || closing)
    return
  if (projects.value.length < 2) return report('Add at least two projects to reorder them.')
  menu.value = undefined
  reordering.value = true
  void nextTick(() => reorderDone.value?.focus())
}
const canReorder = computed(
  () =>
    reordering.value &&
    !!loaded.value &&
    projects.value.length > 1 &&
    !transferring.value &&
    !dialogOpen.value &&
    !dragging.value,
)
const { source, gap, begin } = useProjectOrder(canReorder, moveProject)
async function moveProject(from: number, to: number, handle?: HTMLElement) {
  if (!canReorder.value || adding || removing || closing || source.value >= 0) return
  const next = reordered(projects.value, from, to)
  if (next === projects.value || !(await save(next))) return
  projects.value = next
  await nextTick()
  handle?.focus({ preventScroll: true })
  handle?.scrollIntoView({ block: 'nearest' })
}
function nextImport() {
  const job = queue.shift()
  editor.value = job ? { project: job.p, mode: 'import', initial: job.initial } : undefined
}
let adding = false
async function add(paths?: string[]) {
  if (adding || saving || transferring.value || dialogOpen.value || !loaded.value) return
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
  const next = [...projects.value],
    fresh: Project[] = []
  const key = (p: string) => (windows ? p.toLowerCase() : p)
  for (const path of folders) {
    if (next.some((p) => key(p.path) === key(path))) continue
    const p = { id: crypto.randomUUID(), path, commands: [] }
    fresh.push(p)
    next.push(p)
  }
  if (!(await save(next))) return
  projects.value = next
  filter.value = ''
  select(projects.value.find((p) => key(p.path) === key(folders[0]))!)
  for (const item of fresh) {
    const p = projects.value.find((x) => x.id === item.id)!
    setup(p)
    const initial = await invoke<Manifest[]>('discover', { path: p.path })
    if (initial.length) queue.push({ p, initial })
  }
  if (!editor.value) nextImport()
}
async function update(p: Project, patch: Partial<Project>) {
  const next = { ...p, ...patch }
  if (!(await save(projects.value.map((item) => (item.id === p.id ? next : item))))) return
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
  setup(p)
  filter.value = ''
  if (changed) select(p, changed.id)
  if (selected.value && !project.value) select(p)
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
  if (project.value === p && fileEditor.value && !(await fileEditor.value.canLeave())) return
  const next = projects.value.filter((item) => item.id !== p.id)
  if (!(await save(next))) return
  for (const item of p.commands) {
    sessions.get(item.id)?.dispose()
    sessions.delete(item.id)
  }
  localStorage.removeItem(accessKey(p))
  collapsed.delete(p.id)
  layouts.delete(p.id)
  projects.value = next
  void connectAgents()
  if (!project.value) {
    if (next.length) activate(next[0])
    else selected.value = ''
  }
}
async function chooseIcon(p: Project) {
  const path = await open({
    filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'ico', 'svg', 'webp', 'gif'] }],
  })
  if (path) await update(p, { iconPath: path })
}
function popup(e: MouseEvent, p: Project, c?: CommandSpec) {
  menu.value = {
    project: p,
    command: c,
    x: Math.min(e.clientX, innerWidth - 260),
    y: Math.min(e.clientY, innerHeight - (c ? 270 : 410)),
  }
}
async function run(id = selected.value, restart = false) {
  const s = sessions.get(id)
  if (!s) return
  if (!(await select(s.project, id))) return
  if (s.active) s.stop(restart)
  else void s.start()
}
function resizePanes(e: PointerEvent, index: number) {
  const divider = e.currentTarget as HTMLElement
  const panes = layout.value!.panes
  const left = panes[index - 1],
    right = panes[index]
  const start = divider.previousElementSibling!.getBoundingClientRect().width
  const total = start + divider.nextElementSibling!.getBoundingClientRect().width
  const minimum = parseFloat(getComputedStyle(divider.previousElementSibling!).minWidth)
  const weight = left.weight + right.weight
  divider.setPointerCapture(e.pointerId)
  divider.onpointermove = (event) => {
    const width = Math.max(minimum, Math.min(total - minimum, start + event.clientX - e.clientX))
    left.weight = (weight * width) / total
    right.weight = weight - left.weight
  }
  divider.onlostpointercapture = () => {
    divider.onpointermove = null
  }
}
function resizeSidebar(e: PointerEvent) {
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  target.onpointermove = (event) => {
    sidebarSize.value = Math.max(minSidebar, Math.min(maxSidebar, innerWidth - 600, event.clientX))
  }
  target.onlostpointercapture = () => {
    target.onpointermove = null
    localStorage.setItem('sidebar', String(sidebarSize.value))
  }
}
function shortcut(e: KeyboardEvent) {
  if (transferring.value || installing.value) return
  if (e.key === 'Escape') {
    if (cleaning.value) return
    if (reordering.value && !dialogOpen.value) {
      reordering.value = false
      e.preventDefault()
      e.stopPropagation()
      return
    }
    buildId.value = ''
    menu.value = undefined
    about.value = false
    agentsOpen.value = false
    contextId.value = ''
    if (editor.value) nextImport()
    return
  }
  if (!(windows ? e.ctrlKey : e.metaKey) || dialogOpen.value) return
  const key = e.key.toLowerCase()
  const p = project.value
  if (key === 's' && fileEditor.value) void fileEditor.value.save()
  else if (key === 'o') void add()
  else if (key === 'n' && p) editor.value = { project: p, mode: 'edit' }
  else if (key === 'i' && p && e.shiftKey) editor.value = { project: p, mode: 'import' }
  else if (key === 'e' && p && e.shiftKey) explore(p)
  else if (key === 'g' && p && e.shiftKey) select(p, p.id)
  else if (key === 'r') {
    if (command.value) run(selected.value, e.shiftKey)
    else projectView.value?.refresh()
  } else if (key === 'k' && session.value?.term) session.value.term.clear()
  else if (/^[1-9]$/.test(key) && commands.value[+key - 1]) {
    filter.value = ''
    const id = commands.value[+key - 1].id
    select(sessions.get(id)!.project, id)
  } else return
  e.preventDefault()
  e.stopPropagation()
}
let removing = false
let closing = false
async function stopCommands() {
  running.value.forEach((s) => s.stop())
  for (let n = 0; n < 35 && running.value.length; n++) await new Promise((r) => setTimeout(r, 100))
}
function showAbout() {
  if (dialogOpen.value || transferring.value || adding || removing || closing) return
  about.value = true
}
const updateLabel = computed(() => `Update to ${available.value?.version} and restart Project Hub`)
async function updateAndRestart() {
  if (closing || adding || removing || transferring.value || loaded.value === null) return
  if (dialogOpen.value && !about.value) return
  if (fileEditor.value && !(await fileEditor.value.canLeave())) return
  await installUpdate(
    async () =>
      !running.value.length ||
      confirm(
        'Project Hub will stop all running commands and restart after the download finishes.',
        { title: 'Update Project Hub', okLabel: 'Stop and Update' },
      ),
    stopCommands,
  )
  if (!about.value && !available.value) report(updateStatus.value)
}
async function closeApp() {
  if (installing.value) return report('Wait for the update to finish.')
  if (cleaning.value) return report('Wait for cleanup to finish.')
  if (closing) return
  closing = true
  if (fileEditor.value && !(await fileEditor.value.canLeave())) {
    closing = false
    return
  }
  if (running.value.length) {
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
let updateTimer: number | undefined
onUnmounted(() => window.clearInterval(updateTimer))
onMounted(async () => {
  if (updatesEnabled) {
    void checkForUpdates()
    updateTimer = window.setInterval(checkForUpdates, 6 * 60 * 60 * 1000)
  }
  document.addEventListener('keydown', shortcut, true)
  window.addEventListener('error', (e) => report(e.message))
  window.addEventListener('unhandledrejection', (e) => report(e.reason))
  await win.onCloseRequested((e) => {
    e.preventDefault()
    void closeApp()
  })
  const file: SubmenuOptions = {
    text: 'File',
    items: [
      { text: 'Add Project…', accelerator: 'CmdOrCtrl+O', action: () => void add() },
      {
        text: 'Add Command…',
        accelerator: 'CmdOrCtrl+N',
        action: () => {
          if (project.value && !dialogOpen.value && !transferring.value)
            editor.value = { project: project.value, mode: 'edit' }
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
    checked: hardwareAcceleration.value,
    action: () => {
      hardwareAcceleration.value = !hardwareAcceleration.value
      localStorage.setItem('hardwareAcceleration', String(hardwareAcceleration.value))
    },
  })
  const aboutMenu = { text: 'About Project Hub', action: showAbout }
  const updateMenu = {
    text: 'Check for Updates…',
    enabled: updatesEnabled,
    action: () => {
      showAbout()
      if (about.value) void checkForUpdates()
    },
  }
  const settings: SubmenuOptions = {
    text: 'Settings',
    items: [
      accelerationItem,
      {
        text: 'AI Agents…',
        action: () => {
          if (!dialogOpen.value && loaded.value && !transferring.value) agentsOpen.value = true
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
        { text: 'Window', items: [{ item: 'Minimize' }, { item: 'Zoom' }, { item: 'Fullscreen' }] },
      ],
    })
    await menu.setAsAppMenu()
  }
  await win.onDragDropEvent((e) => {
    dragging.value = e.payload.type === 'over' || e.payload.type === 'enter'
    if (e.payload.type === 'drop') void add(e.payload.paths)
  })
  try {
    showProjects(await invoke('load'))
    await nextTick()
    sessions.forEach((s) => {
      if (s.command.autoStart) void s.start()
    })
    loaded.value = true
    await connectAgents()
  } catch (e) {
    loaded.value = false
    error.value = String(e)
  }
})
</script>
<template>
  <div
    class="app"
    :inert="transferring"
    @pointerdown="menu = undefined"
    :class="{ dragging }"
    :style="{ '--sidebar': sidebarSize + 'px' }"
  >
    <aside class="sidebar" :inert="about">
      <div class="brand" data-tauri-drag-region>Project Hub</div>
      <div v-if="reordering" class="inline reorder-header" :inert="installing">
        <b>Reorder Projects</b>
        <button ref="reorderDone" class="mint" @click="reordering = false">Done</button>
      </div>
      <div v-else class="search" :inert="installing">
        <Search /><input
          v-model="filter"
          placeholder="Filter projects and commands"
          aria-label="Filter projects and commands"
        /><button v-if="filter" @click="filter = ''"><X /></button>
      </div>
      <div ref="projectList" class="projects" :inert="installing">
        <section
          v-for="{ p, i, items, expanded } in visible"
          :key="p.id"
          :class="{
            moving: source === i,
            'drop-before': gap === i,
            'drop-after': gap === projects.length && i === gap - 1,
          }"
        >
          <div class="project row" @contextmenu.prevent="!reordering && popup($event, p)">
            <button
              :disabled="reordering"
              :title="p.path"
              :aria-expanded="expanded"
              @click="toggleProject(p.id)"
            >
              <component v-if="!reordering" :is="expanded ? ChevronDown : ChevronRight" /><img
                v-if="icons.get(p.id)"
                :src="icons.get(p.id)"
                draggable="false"
                alt=""
              /><Folder v-else :color="colors[i % 5]" :fill="colors[i % 5]" /><b class="ellipsis">{{
                title(p)
              }}</b>
              <i
                v-if="!expanded && activeProjects.has(p.id)"
                class="dot Running"
                role="img"
                aria-label="Active command"
              />
            </button>
            <button
              v-if="reordering"
              :disabled="!canReorder"
              class="project-grip"
              :aria-label="'Reorder ' + title(p)"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              :title="'Drag to reorder · ' + (windows ? 'Alt' : 'Option') + ' + ↑ or ↓'"
              @pointerdown="begin($event, i)"
              @keydown.alt.up.prevent="moveProject(i, i - 1, $event.currentTarget as HTMLElement)"
              @keydown.alt.down.prevent="moveProject(i, i + 1, $event.currentTarget as HTMLElement)"
            >
              <GripVertical />
            </button>
            <button v-else title="Project options" @click="popup($event, p)"><Ellipsis /></button>
          </div>
          <template v-if="expanded">
            <SidebarChanges
              :summary="summaries.get(p.path)"
              :narrow="sidebarSize < 260"
              :class="{ chosen: selected === p.id && !exploring }"
              @click="select(p, p.id)"
            />
            <button
              class="row sub mint"
              v-if="!p.commands.length"
              @click="editor = { project: p, mode: 'import' }"
            >
              <Download />Import Scripts…
            </button>
            <div
              class="row sub"
              v-for="c in items"
              :key="c.id"
              :class="{ chosen: selected === c.id, visiblePane: command && layout?.has(c.id) }"
              @contextmenu.prevent="popup($event, p, c)"
            >
              <button :title="c.script" @click="select(p, c.id, $event.shiftKey)">
                <i class="dot" :class="sessions.get(c.id)?.phase" /><span class="ellipsis">{{
                  c.name
                }}</span>
              </button>
              <button
                v-if="sessions.get(c.id)?.phase === 'Running'"
                class="restart"
                title="Restart"
                :aria-label="'Restart ' + c.name"
                @click="run(c.id, true)"
              >
                <RotateCw />
              </button>
              <button
                class="quick"
                :class="{ active: sessions.get(c.id)?.active }"
                :title="sessions.get(c.id)?.active ? 'Stop' : 'Run'"
                @click="run(c.id)"
              >
                <component :is="sessions.get(c.id)?.active ? Square : Play" />
              </button>
              <small class="shortcut" v-if="commands.indexOf(c) < 9"
                >{{ mod }}{{ commands.indexOf(c) + 1 }}</small
              >
            </div>
            <div class="build-footer" v-if="usage.has(p.id)">
              <button
                class="row sub"
                aria-haspopup="dialog"
                :title="'Rust Builds · ' + total(usage.get(p.id)) + ' across all folders'"
                @click="buildId = p.id"
              >
                <HardDrive />Rust Builds<span class="spacer" /><small>{{
                  sidebarSizeLabel(usage.get(p.id))
                }}</small>
              </button>
            </div>
          </template>
        </section>
        <div v-if="filter && !visible.length" class="empty">No matches</div>
      </div>
      <div
        ref="projectPreview"
        v-show="source >= 0"
        class="project-preview ellipsis"
        aria-hidden="true"
      >
        {{ projects[source] && title(projects[source]) }}
      </div>
      <footer>
        <span v-if="installing" role="status" class="ellipsis">{{ updateStatus }}</span>
        <template v-else>
          <button @click="add()" :disabled="!loaded"><FolderPlus />Add Project</button>
          <small v-if="running.length" class="ellipsis">{{ running.length }} running</small>
          <button
            v-if="available"
            class="sidebar-update"
            :title="updateLabel"
            :aria-label="updateLabel"
            :disabled="checking || loaded === null"
            @click="updateAndRestart"
          >
            <CircleArrowUp />
          </button>
        </template>
      </footer>
    </aside>
    <div class="divider" @pointerdown="resizeSidebar"></div>
    <main :inert="about || installing">
      <div
        class="panes"
        v-if="project && command && layout"
        :class="{ split: layout.panes.length > 1 }"
      >
        <template v-for="(pane, index) in layout.panes" :key="pane.id">
          <div
            v-if="index"
            class="divider"
            title="Drag to resize · Double-click for equal widths"
            @pointerdown="resizePanes($event, index)"
            @dblclick="layout.balance()"
          />
          <CommandPane
            :id="pane.id"
            :active="selected === pane.id"
            :hardware-acceleration="hardwareAcceleration"
            :style="{ flexGrow: pane.weight }"
            :mod="mod"
            @focus="focusPane(pane.id)"
          />
        </template>
      </div>
      <Explorer
        v-else-if="project && exploring"
        :key="project.id"
        :project="project"
        ref="projectView"
        @saved="refreshPath(project.path)"
      />
      <Changes
        v-else-if="project"
        :key="project.id"
        :project="project"
        ref="projectView"
        @summary="updateSummary"
        @error="report"
      />
      <div v-else class="welcome empty">
        <img :src="logo" alt="" />
        <h1>Project Hub</h1>
        <p>Run commands and review Git changes in one place.</p>
        <button class="primary" @click="add()" :disabled="!loaded"><FolderPlus />Add Project</button
        >or drop a folder here
      </div>
    </main>
    <div
      class="menu"
      v-if="menu"
      :style="{ top: menu.y + 'px', left: menu.x + 'px' }"
      @pointerdown.stop
      @click="menu = undefined"
    >
      <template v-if="menu.command">
        <button @click="run(menu.command.id)">
          <component :is="sessions.get(menu.command.id)?.active ? Square : Play" />
          {{ sessions.get(menu.command.id)?.active ? 'Stop' : 'Run' }}
        </button>
        <button @click="contextId = menu.command.id"><Copy />Copy Context for AI…</button>
        <button
          :disabled="sessions.get(menu.command.id)?.active"
          @click="editor = { project: menu.project, mode: 'edit', command: menu.command }"
        >
          <SquarePen />Edit Command…
        </button>
        <button
          v-if="command && project === menu.project && !layout?.has(menu.command.id)"
          @click="select(menu.project, menu.command.id, true)"
        >
          <Columns2 />Open Beside
        </button>
        <button
          v-else-if="command && project === menu.project && layout && layout.panes.length > 1"
          title="Close this pane without stopping the command"
          @click="closePane(menu.command.id)"
        >
          <X />Close Pane
        </button>
        <button
          v-if="sessions.get(menu.command.id)?.term"
          :disabled="sessions.get(menu.command.id)?.phase === 'Stopping'"
          @click="run(menu.command.id, true)"
        >
          <RotateCw />Restart
        </button>
        <button
          v-if="sessions.get(menu.command.id)?.term"
          @click="sessions.get(menu.command.id)?.term?.clear()"
        >
          <Eraser />Clear Scrollback
        </button>
      </template>
      <template v-else>
        <button @click="explore(menu.project)">
          <Files />Explorer<span class="spacer" /><small>{{
            windows ? 'Ctrl+Shift+E' : '⇧⌘E'
          }}</small>
        </button>
        <hr />
        <button @click="editor = { project: menu.project, mode: 'edit' }">
          <Plus />Add Command…
        </button>
        <button @click="editor = { project: menu.project, mode: 'import' }">
          <Download />Import Scripts…
        </button>
        <hr />
        <button @click="editor = { project: menu.project, mode: 'rename' }">
          <TextCursorInput />Rename Project…
        </button>
        <button v-if="projects.length > 1" @click="startReordering">
          <GripVertical />Reorder Projects
        </button>
        <button @click="chooseIcon(menu.project)"><Image />Choose Icon…</button>
        <button v-if="menu.project.iconPath" @click="update(menu.project, { iconPath: null })">
          Use Automatic Icon
        </button>
        <hr />
        <button
          v-for="target in appTargets"
          :key="target"
          :title="menu.project[target] || undefined"
          @click="invoke('open_project', { id: menu.project.id, target }).catch(report)"
        >
          <component :is="target === 'editorApp' ? CodeXml : FolderOpen" />
          <span class="ellipsis">Open in {{ appName(menu.project, target, windows) }}</span>
        </button>
        <button @click="editor = { project: menu.project, mode: 'apps' }">
          <Settings2 />Configure Open In…
        </button>
      </template>
      <hr />
      <button @click="remove(menu.project, menu.command)">
        <Trash2 />Remove {{ menu.command ? 'Command' : 'Project' }} from List…
      </button>
    </div>
    <BuildStorage
      v-if="buildProject && usage.has(buildId)"
      :refreshing="refreshingBuilds"
      :project="buildProject"
      :windows="windows"
      :usage="usage.get(buildId)!"
      :active="buildProject.commands.some((c) => sessions.get(c.id)?.active)"
      v-model:cleaning="cleaning"
      @refresh="refreshBuilds"
      @close="buildId = ''"
    />
    <div class="overlay" v-if="agentsOpen">
      <AgentSettings :projects="projects" @save="connectAgents" @close="agentsOpen = false" />
    </div>
    <div class="overlay" v-if="contextId">
      <ContextPreview :id="contextId" @close="contextId = ''" @copied="copiedContext" />
    </div>
    <div class="overlay" v-if="editor">
      <OpenInSettings
        v-if="editor.mode === 'apps'"
        :project="editor.project"
        :windows="windows"
        @save="(patch) => editor && update(editor.project, patch)"
        @close="nextImport"
      />
      <Editor
        v-else
        :key="editor.project.id + editor.mode"
        :project="editor.project"
        :mode="editor.mode"
        :command="editor.command"
        :initial="editor.initial"
        :windows="windows"
        @save="(patch) => editor && update(editor.project, patch)"
        @close="nextImport"
      />
    </div>
    <div class="overlay" v-if="about" @click.self="!installing && (about = false)">
      <div class="modal about" role="dialog" aria-labelledby="about-title">
        <div class="about-heading">
          <img :src="logo" alt="" />
          <div>
            <h2 id="about-title">Project Hub</h2>
            <small v-if="version">Version {{ version }}</small>
          </div>
        </div>
        <div class="about-links" :inert="installing">
          <button @click="openUrl('https://www.sitefinitysteve.com')">
            <Globe />
            <span>Steve McNiven-Scott<small>SitefinitySteve</small></span>
            <ExternalLink />
          </button>
          <button @click="openUrl('https://github.com/sitefinitysteve/project-hub')">
            <GitBranch />
            View on GitHub
            <ExternalLink />
          </button>
        </div>
        <div v-if="updatesEnabled" class="update-actions">
          <small role="status" v-show="updateStatus">{{ updateStatus }}</small>
          <button
            v-if="available"
            class="primary"
            :disabled="checking || installing || loaded === null"
            @click="updateAndRestart"
          >
            <Download />Update and Restart
          </button>
          <button v-else-if="!installed" :disabled="checking" @click="checkForUpdates">
            <RotateCw />Check for Updates
          </button>
        </div>
        <button :class="{ primary: !available }" :disabled="installing" @click="about = false">
          Done
        </button>
      </div>
    </div>
    <button v-if="error" class="toast" @click="error = ''">{{ error }}<X /></button>
  </div>
</template>

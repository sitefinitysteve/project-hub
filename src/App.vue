<script setup lang="ts">
import { computed, onMounted, reactive, ref, nextTick, defineAsyncComponent } from 'vue'
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { Menu } from '@tauri-apps/api/menu'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open, confirm } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderPlus,
  FolderOpen,
  Search,
  Ellipsis,
  Plus,
  GitBranch,
  Play,
  Square,
  Columns2,
  RotateCw,
  Eraser,
  SquarePen,
  Download,
  Image,
  Trash2,
  Info,
  ExternalLink,
  X,
  TextCursorInput,
} from '@lucide/vue'
import { basename, title, type CommandSpec, type Project, type Manifest } from './model'
import { sessions, Session } from './sessions'
import { PaneLayout } from './panes'
import CommandPane from './CommandPane.vue'
import Editor from './Editor.vue'
import logo from '../src-tauri/icons/128x128@2x.png'
const Changes = defineAsyncComponent(() => import('./Changes.vue'))
const changes = ref<{ refresh: () => void }>()
const win = getCurrentWindow()
const version = ref('')
void getVersion().then((value) => (version.value = value))
const windows = navigator.userAgent.includes('Windows')
const mod = windows ? 'Ctrl+' : '⌘'
const projects = ref<Project[]>([]),
  filter = ref(''),
  selected = ref(''),
  error = ref(''),
  loaded = ref(false),
  about = ref(false),
  dragging = ref(false)
const icons = reactive<Record<string, string>>({})
const collapsed = reactive(new Set<string>())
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
const layouts = reactive(new Map<string, PaneLayout>())
const layout = computed(() => project.value && layouts.get(project.value.id))
const editor = ref<{
  project: Project
  mode: 'edit' | 'rename' | 'import'
  command?: CommandSpec
  initial?: Manifest[]
}>()
const menu = ref<{ project: Project; command?: CommandSpec; x: number; y: number }>()
const sidebarSize = ref(Number(localStorage.getItem('sidebar')) || 274)
const queue: { p: Project; initial: Manifest[] }[] = []
const matches = (s: string) => s.toLowerCase().includes(filter.value.toLowerCase())
const visible = computed(() =>
  projects.value
    .map((p, i) => {
      const all = matches(title(p)) || matches(basename(p.path))
      const items = p.commands.filter((c) => all || matches(c.name) || matches(c.script))
      return { p, i, items, show: all || items.length }
    })
    .filter((r) => r.show),
)
let timer: number
function report(e: unknown) {
  error.value = String(e)
  clearTimeout(timer)
  timer = window.setTimeout(() => (error.value = ''), 6500)
}
function select(p: Project, id?: string, beside = false) {
  if (!layouts.has(p.id)) layouts.set(p.id, new PaneLayout())
  const group = layouts.get(p.id)!
  selected.value = id || group.active || p.commands[0]?.id || p.id
  if (selected.value !== p.id) group.open(selected.value, beside)
  collapsed.delete(p.id)
}
function closePane(id: string) {
  const group = layout.value!
  group.close(id)
  selected.value = group.active
}
function setup(p: Project) {
  void invoke<string | null>('icon', { path: p.path, custom: p.iconPath || null })
    .then((image) => (icons[p.id] = image || ''))
    .catch(report)
  for (const c of p.commands) {
    if (!sessions.has(c.id)) sessions.set(c.id, new Session(p, c, report))
  }
}
async function save(next: Project[]) {
  if (!loaded.value) return false
  try {
    await invoke('save', { projects: next })
    return true
  } catch (e) {
    report(e)
    return false
  }
}
function nextImport() {
  const job = queue.shift()
  editor.value = job ? { project: job.p, mode: 'import', initial: job.initial } : undefined
}
async function add(paths?: string[]) {
  if (editor.value || about.value || !loaded.value) return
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
  const next = projects.value.filter((item) => item.id !== p.id)
  if (!(await save(next))) return
  for (const item of p.commands) {
    sessions.get(item.id)?.dispose()
    sessions.delete(item.id)
  }
  layouts.delete(p.id)
  projects.value = next
  if (!project.value) {
    if (next.length) select(next[0])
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
    y: Math.min(e.clientY, innerHeight - (c ? 238 : 300)),
  }
}
function run(id = selected.value, restart = false) {
  const s = sessions.get(id)
  if (!s) return
  select(s.project, id)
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
    sidebarSize.value = Math.max(218, Math.min(390, innerWidth - 600, event.clientX))
  }
  target.onlostpointercapture = () => {
    target.onpointermove = null
    localStorage.setItem('sidebar', String(sidebarSize.value))
  }
}
function shortcut(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    menu.value = undefined
    about.value = false
    if (editor.value) nextImport()
    return
  }
  if (!(windows ? e.ctrlKey : e.metaKey) || editor.value || about.value) return
  const key = e.key.toLowerCase()
  const p = project.value
  if (key === 'o') void add()
  else if (key === 'n' && p) editor.value = { project: p, mode: 'edit' }
  else if (key === 'i' && p && e.shiftKey) editor.value = { project: p, mode: 'import' }
  else if (key === 'g' && p && e.shiftKey) select(p, p.id)
  else if (key === 'r') {
    if (command.value) run(selected.value, e.shiftKey)
    else changes.value?.refresh()
  } else if (key === 'k' && session.value?.term) session.value.term.clear()
  else if (/^[1-9]$/.test(key) && commands.value[+key - 1]) {
    filter.value = ''
    const id = commands.value[+key - 1].id
    select(sessions.get(id)!.project, id)
  } else return
  e.preventDefault()
  e.stopPropagation()
}
let closing = false
async function closeApp() {
  if (closing) return
  closing = true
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
    running.value.forEach((s) => s.stop())
    for (let n = 0; n < 35 && running.value.length; n++)
      await new Promise((r) => setTimeout(r, 100))
  }
  await win.destroy()
}
onMounted(async () => {
  document.addEventListener('keydown', shortcut, true)
  window.addEventListener('error', (e) => report(e.message))
  window.addEventListener('unhandledrejection', (e) => report(e.reason))
  await win.onCloseRequested((e) => {
    e.preventDefault()
    void closeApp()
  })
  if (!windows) {
    const menu = await Menu.new({
      items: [
        {
          text: 'Project Hub',
          items: [
            {
              text: 'About Project Hub',
              action: () => {
                about.value = true
              },
            },
            { item: 'Separator' },
            { item: 'Hide' },
            { item: 'HideOthers' },
            { item: 'ShowAll' },
            { item: 'Separator' },
            { text: 'Quit Project Hub', accelerator: 'Cmd+Q', action: () => void closeApp() },
          ],
        },
        {
          text: 'File',
          items: [
            { text: 'Add Project…', accelerator: 'Cmd+O', action: () => void add() },
            {
              text: 'Add Command…',
              accelerator: 'Cmd+N',
              action: () => {
                if (project.value && !editor.value)
                  editor.value = { project: project.value, mode: 'edit' }
              },
            },
            { item: 'Separator' },
            { item: 'CloseWindow' },
          ],
        },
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
    projects.value = await invoke('load')
    loaded.value = true
    projects.value.forEach(setup)
    if (projects.value[0]) select(projects.value[0])
    await nextTick()
    sessions.forEach((s) => {
      if (s.command.autoStart) void s.start()
    })
  } catch (e) {
    error.value = String(e)
  }
})
</script>
<template>
  <div
    class="app"
    @pointerdown="menu = undefined"
    :class="{ dragging }"
    :style="{ '--sidebar': sidebarSize + 'px' }"
  >
    <aside class="sidebar">
      <div class="brand" data-tauri-drag-region>Project Hub</div>
      <div class="search">
        <Search /><input
          v-model="filter"
          placeholder="Filter projects and commands"
          aria-label="Filter projects and commands"
        /><button v-if="filter" @click="filter = ''"><X /></button>
      </div>
      <div class="projects">
        <section v-for="{ p, i, items } in visible" :key="p.id">
          <div class="project row" @contextmenu.prevent="popup($event, p)">
            <button
              :title="p.path"
              @click="collapsed.has(p.id) ? collapsed.delete(p.id) : collapsed.add(p.id)"
            >
              <component :is="collapsed.has(p.id) && !filter ? ChevronRight : ChevronDown" /><img
                v-if="icons[p.id]"
                :src="icons[p.id]"
                alt=""
              /><Folder v-else :color="colors[i % 5]" :fill="colors[i % 5]" /><b class="ellipsis">{{
                title(p)
              }}</b>
            </button>
            <button title="Add command" @click="editor = { project: p, mode: 'edit' }">
              <Plus />
            </button>
            <button title="Project options" @click="popup($event, p)"><Ellipsis /></button>
          </div>
          <template v-if="filter || !collapsed.has(p.id)">
            <button
              class="row sub git"
              :class="{ chosen: selected === p.id }"
              @click="select(p, p.id)"
            >
              <GitBranch /> Changes
            </button>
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
          </template>
        </section>
        <div v-if="filter && !visible.length" class="empty">No matches</div>
      </div>
      <footer>
        <button @click="add()" :disabled="!loaded"><FolderPlus />Add Project</button
        ><span class="spacer" /><small v-if="running.length">{{ running.length }} running</small
        ><button @click="about = true" title="About Project Hub"><Info /></button>
      </footer>
    </aside>
    <div class="divider" @pointerdown="resizeSidebar"></div>
    <main>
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
            :style="{ flexGrow: pane.weight }"
            :mod="mod"
            @focus="select(project, pane.id)"
          />
        </template>
      </div>
      <Changes
        v-else-if="project"
        :key="project.id"
        :project="project"
        ref="changes"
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
        <button @click="chooseIcon(menu.project)"><Image />Choose Icon…</button>
        <button v-if="menu.project.iconPath" @click="update(menu.project, { iconPath: null })">
          Use Automatic Icon
        </button>
        <button @click="invoke('show_folder', { path: menu.project.path }).catch(report)">
          <FolderOpen />Show in {{ windows ? 'Explorer' : 'Finder' }}
        </button>
      </template>
      <hr />
      <button @click="remove(menu.project, menu.command)">
        <Trash2 />Remove {{ menu.command ? 'Command' : 'Project' }} from List…
      </button>
    </div>
    <div class="overlay" v-if="editor">
      <Editor
        :key="editor.project.id + editor.mode"
        v-bind="editor"
        :windows="windows"
        @save="(patch) => editor && update(editor.project, patch)"
        @close="nextImport"
      />
    </div>
    <div class="overlay" v-if="about" @click.self="about = false">
      <div class="modal about">
        <img :src="logo" alt="" />
        <h2>Project Hub</h2>
        <small v-if="version">Version {{ version }}</small>
        <hr />
        <b>Steve McNiven-Scott</b
        ><button class="mint" @click="openUrl('https://www.sitefinitysteve.com')">
          SitefinitySteve <ExternalLink /></button
        ><button @click="openUrl('https://github.com/sitefinitysteve/project-hub')">
          View on GitHub <ExternalLink /></button
        ><button class="primary" @click="about = false">Done</button>
      </div>
    </div>
    <button v-if="error" class="toast" @click="error = ''">{{ error }}<X /></button>
  </div>
</template>

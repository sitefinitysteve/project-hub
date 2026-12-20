<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, defineAsyncComponent } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import {
  GitBranch,
  RefreshCw,
  File,
  Plus,
  Minus,
  ChevronRight,
  ChevronDown,
  Columns2,
  Rows3,
  PanelRight,
} from '@lucide/vue'
import { parseStatus, title, basename, type Change, type Project } from './model'
import Patch from './Patch.vue'
const Markdown = defineAsyncComponent(() => import('./Markdown.vue'))
const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ error: [string] }>()
const root = ref(''),
  branch = ref(''),
  files = ref<Change[]>([]),
  selected = ref(''),
  problem = ref(''),
  busy = ref(false),
  ready = ref(false)
const modes = ['Unified', 'Split', 'Full File']
const mode = ref(modes.find((m) => m === localStorage.getItem('view')) || 'Unified')
const current = computed(() => files.value.find((f) => f.key === selected.value))
const markdown = computed(() => /\.(md|markdown|mdown|mkd)$/i.test(current.value?.path ?? ''))
const documentViews = ['Diff', 'Raw', 'Preview'] as const
const view = ref<(typeof documentViews)[number]>('Diff')
const reading = computed(() => markdown.value && view.value !== 'Diff')
const source = ref<string>()
const readError = ref('')
const hidden = ref(new Set<boolean>())
const groups = computed(() =>
  [true, false].map((staged) => ({
    staged,
    name: staged ? 'Staged' : 'Changes',
    items: files.value.filter((f) => f.staged === staged),
  })),
)
type Preview = { text: string; truncated: boolean; compact: boolean }
const patch = ref<Preview>()
function clearPreview() {
  patch.value = undefined
  source.value = undefined
  readError.value = ''
}
let seq = 0,
  timer: number
async function refresh() {
  const n = ++seq
  try {
    const [dir, data] = await invoke<[string, string]>('status', { path: props.project.path })
    if (n !== seq) return
    root.value = dir
    const repo = parseStatus(data)
    branch.value = repo.branch
    files.value = repo.files
    problem.value = ''
    ready.value = true
    if (!current.value) {
      selected.value = groups.value.flatMap((g) => g.items)[0]?.key || ''
      clearPreview()
    }
    const file = current.value
    if (file && reading.value) {
      try {
        const text = await invoke<string>('markdown', { root: dir, file })
        if (n === seq) {
          source.value = text
          readError.value = ''
        }
      } catch (e) {
        if (n === seq) readError.value = String(e)
      }
    } else if (file) {
      const next = await invoke<Preview>('diff', {
        root: dir,
        file,
        full: mode.value === 'Full File',
      })
      if (n === seq && (patch.value?.text !== next.text || patch.value.compact !== next.compact))
        patch.value = next
    }
  } catch (e) {
    if (n === seq) problem.value = String(e)
  }
}
function choose(f: Change) {
  if (current.value?.key !== f.key) {
    selected.value = f.key
    clearPreview()
    void refresh()
  }
}
async function toggle(file: Change) {
  if (busy.value || file.status === '!') return
  busy.value = true
  ++seq
  try {
    await invoke('toggle', { root: root.value, file })
    if (selected.value === file.key) {
      selected.value = (file.staged ? '-' : '+') + file.path
      clearPreview()
      hidden.value.delete(!file.staged)
    }
  } catch (e) {
    emit('error', String(e))
  } finally {
    busy.value = false
    void refresh()
  }
}
watch(view, (next, previous) => {
  if (next !== 'Diff' && previous !== 'Diff') return
  clearPreview()
  void refresh()
})
watch(mode, () => {
  localStorage.setItem('view', mode.value)
  patch.value = undefined
  void refresh()
})
function tick() {
  if (!busy.value && document.hasFocus()) void refresh()
}
onMounted(() => {
  void refresh()
  timer = window.setInterval(tick, 3000)
  window.addEventListener('focus', tick)
})
onUnmounted(() => {
  ++seq
  clearInterval(timer)
  window.removeEventListener('focus', tick)
})
defineExpose({ refresh })
</script>
<template>
  <header class="heading" data-tauri-drag-region>
    <span class="muted ellipsis" :title="project.path">{{ title(project) }}</span><ChevronRight /><b
      >Changes</b
    ><span class="spacer" data-tauri-drag-region />
    <span class="branch muted ellipsis" :title="branch"><GitBranch /> {{ branch }}</span>
    <div v-if="!reading" class="segments">
      <button
        v-for="(m, i) in modes"
        :key="m"
        :class="{ selected: mode === m }"
        @click="mode = m"
        :title="m"
        :aria-pressed="mode === m"
      >
        <component :is="[Rows3, Columns2, PanelRight][i]" />{{ m }}
      </button>
    </div>
    <button title="Refresh changes" @click="refresh"><RefreshCw /></button>
  </header>
  <div v-if="problem" class="empty">{{ problem }}</div>
  <div v-else-if="!files.length" class="empty">
    {{ ready ? 'Working tree clean' : 'Reading Git status…' }}
  </div>
  <div v-else class="review">
    <aside class="files">
      <section v-for="group in groups" :key="group.name">
        <button
          class="group"
          @click="hidden.has(group.staged) ? hidden.delete(group.staged) : hidden.add(group.staged)"
        >
          <component :is="hidden.has(group.staged) ? ChevronRight : ChevronDown" />{{ group.name
          }}<span class="spacer" />{{ group.items.length }}
        </button>
        <template v-if="!hidden.has(group.staged)">
          <div
            v-for="f in group.items"
            :key="f.key"
            class="file row"
            :class="{ chosen: selected === f.key }"
          >
            <button @click="choose(f)" :title="(f.original ? f.original + ' → ' : '') + f.path">
              <File /><span class="ellipsis">{{ basename(f.path) }}</span
              ><small class="ellipsis">{{ f.path.slice(0, f.path.lastIndexOf('/') + 1) }}</small>
            </button>
            <button
              :disabled="busy || f.status === '!'"
              @click="toggle(f)"
              class="file-action"
              :class="'status-' + f.status"
              :title="
                f.status === '!'
                  ? 'Resolve conflict in your editor'
                  : f.staged
                    ? 'Unstage file'
                    : 'Stage file'
              "
            >
              <b>{{ f.status }}</b><component
                v-if="f.status !== '!'"
                :is="f.staged ? Minus : Plus"
              />
            </button></div
        ></template>
      </section>
    </aside>
    <div class="review-body" v-if="current">
      <div class="file-heading">
        <span class="ellipsis" :title="current.path">{{ current.path }}</span><span
          class="spacer"
        />
        <div class="segments" v-if="markdown" aria-label="Markdown view">
          <button
            v-for="item in documentViews"
            :key="item"
            :class="{ selected: view === item }"
            :aria-pressed="view === item"
            @click="view = item"
          >
            {{ item }}
          </button>
        </div>
        <button
          class="secondary"
          :disabled="busy || current.status === '!'"
          @click="toggle(current)"
        >
          {{ current.staged ? 'Unstage' : 'Stage' }}
        </button>
      </div>
      <template v-if="reading">
        <div v-if="current.status === 'D'" class="notice">Showing the version before deletion.</div>
        <div class="empty" v-if="readError">{{ readError }}</div>
        <div class="empty" v-else-if="source === undefined">Reading Markdown…</div>
        <div class="empty" v-else-if="!source">Empty file</div>
        <pre v-else-if="view === 'Raw'" class="markdown-raw" :key="current.key">{{ source }}</pre>
        <Markdown v-else :key="current.key" :source="source" :root="root" :file="current" />
      </template>
      <Patch v-else-if="patch" :key="current.key + mode" :patch="patch" :mode="mode" />
    </div>
  </div>
  <footer>
    <span class="ellipsis">{{ root || project.path }}</span><span class="spacer" />{{
      current ? (current.staged ? 'Staged' : 'Working tree') : ''
    }}
  </footer>
</template>

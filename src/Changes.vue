<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onUnmounted, defineAsyncComponent } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { GitBranch, RefreshCw, ChevronRight, Columns2, Rows3, PanelRight } from '@lucide/vue'
import ChangedFiles from './ChangedFiles.vue'
import { parseStatus, title, type Change, type Project } from './model'
import { diffModes, savedDiffView } from './configuration'
import { useFilesWidth } from './useFilesWidth'
import Patch from './Patch.vue'
import LineCounts from './LineCounts.vue'
import { readLineStats, changeSummary, type ChangeSummary, type Stats } from './gitStats'
const Markdown = defineAsyncComponent(() => import('./Markdown.vue'))
const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ error: [string]; summary: [path: string, summary?: ChangeSummary] }>()
const root = ref(''),
  branch = ref(''),
  files = ref<Change[]>([]),
  selected = ref(''),
  problem = ref(''),
  busy = ref(false),
  ready = ref(false)
const mode = ref(savedDiffView())
const { filesWidth, resizeFiles, resetFilesWidth } = useFilesWidth('changesFilesWidth')

const current = computed(() => files.value.find((f) => f.key === selected.value))
const markdown = computed(() => /\.(md|markdown|mdown|mkd)$/i.test(current.value?.path ?? ''))
const documentViews = ['Diff', 'Raw', 'Preview'] as const
const view = ref<(typeof documentViews)[number]>('Diff')
const reading = computed(() => markdown.value && view.value !== 'Diff')
const source = ref<string>()
const readError = ref('')
const stats = shallowRef<Stats>()
const summary = computed(() => changeSummary(files.value, stats.value))
type Preview = { text: string; truncated: boolean; compact: boolean }
const patch = ref<Preview>()
function clearPreview() {
  patch.value = undefined
  source.value = undefined
  readError.value = ''
}
let refreshing = false,
  seq = 0,
  previewSeq = 0,
  timer: number
async function refreshStats(n: number, dir: string, changes: Change[]) {
  const next = await readLineStats(dir, changes)
  if (n !== seq) return
  stats.value = next
  emit('summary', props.project.path, summary.value)
}
async function refresh() {
  const n = ++seq
  refreshing = true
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
      selected.value = repo.files.find((f) => f.staged)?.key ?? repo.files[0]?.key ?? ''
      clearPreview()
    }
    await Promise.all([refreshStats(n, dir, repo.files), refreshPreview()])
  } catch (e) {
    if (n === seq) {
      problem.value = String(e)
      branch.value = ''
      emit('summary', props.project.path)
    }
  } finally {
    if (n === seq) refreshing = false
  }
}
async function refreshPreview() {
  const n = ++previewSeq
  const dir = root.value
  const file = current.value
  try {
    if (file && reading.value) {
      try {
        const text = await invoke<string>('markdown', { root: dir, file })
        if (n === previewSeq) {
          source.value = text
          readError.value = ''
        }
      } catch (e) {
        if (n === previewSeq) readError.value = String(e)
      }
    } else if (file) {
      const next = await invoke<Preview>('diff', {
        root: dir,
        file,
        full: mode.value === 'Full File',
      })
      if (
        n === previewSeq &&
        (patch.value?.text !== next.text || patch.value.compact !== next.compact)
      )
        patch.value = next
    }
  } catch (e) {
    if (n === previewSeq) problem.value = String(e)
  }
}
function choose(f: Change) {
  if (current.value?.key !== f.key) {
    selected.value = f.key
    clearPreview()
    void refreshPreview()
  }
}
async function toggle(file: Change) {
  if (busy.value || file.status === '!') return
  busy.value = true
  ++seq
  ++previewSeq
  try {
    await invoke('toggle', { root: root.value, file })
    if (selected.value === file.key) {
      selected.value = (file.staged ? '-' : '+') + file.path
      clearPreview()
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
  void refreshPreview()
})
watch(mode, () => {
  localStorage.setItem('view', mode.value)
  patch.value = undefined
  void refreshPreview()
})
function tick() {
  if (!refreshing && !busy.value && document.hasFocus()) void refresh()
}
onMounted(() => {
  void refresh()
  timer = window.setInterval(tick, 3000)
  window.addEventListener('focus', tick)
})
onUnmounted(() => {
  ++seq
  ++previewSeq
  clearInterval(timer)
  window.removeEventListener('focus', tick)
})
defineExpose({ refresh })
</script>
<template>
  <header class="heading" data-tauri-drag-region>
    <span class="project-name muted ellipsis" :title="project.path">{{ title(project) }}</span>
    <ChevronRight class="trail" />
    <b>Changes</b>
    <span class="spacer" data-tauri-drag-region />
    <span v-if="branch" class="branch muted ellipsis" :title="branch"
      ><GitBranch /> {{ branch }}</span
    >
    <div
      v-if="ready && !problem"
      class="summary"
      title="Distinct files and combined staged and working tree changes"
    >
      <span>{{ summary.files }} {{ summary.files === 1 ? 'file' : 'files' }}</span>
      <LineCounts :lines="summary.lines" />
    </div>
    <div v-if="!reading" class="segments">
      <button
        v-for="(m, i) in diffModes"
        :key="m"
        :class="{ selected: mode === m }"
        @click="mode = m"
        :title="m"
        :aria-label="m"
        :aria-pressed="mode === m"
      >
        <component :is="[Rows3, Columns2, PanelRight][i]" /><span class="mode-name">{{ m }}</span>
      </button>
    </div>
    <button title="Refresh changes" @click="refresh"><RefreshCw /></button>
  </header>
  <div v-if="problem" class="empty">{{ problem }}</div>
  <div v-else-if="!files.length" class="empty">
    {{ ready ? 'Working tree clean' : 'Reading Git status…' }}
  </div>
  <div v-else class="review">
    <ChangedFiles
      :files="files"
      :selected="current?.key"
      :stats="stats"
      :busy="busy"
      :style="{ width: filesWidth && filesWidth + 'px' }"
      @choose="choose"
      @toggle="toggle"
    />
    <div
      class="divider"
      title="Drag to resize · Double-click to reset"
      @pointerdown="resizeFiles"
      @dblclick="resetFilesWidth"
    ></div>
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

<style scoped>
.heading {
  container-type: inline-size;
}
.heading .branch {
  max-width: 220px;
  flex-shrink: 1;
}
.summary {
  display: flex;
  align-items: center;
  gap: 9px;
  white-space: nowrap;
  padding: 0 4px 0 12px;
  border-left: 1px solid var(--edge);
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
@container (max-width: 765px) {
  .project-name,
  .trail {
    display: none;
  }
}
@container (max-width: 630px) {
  .mode-name {
    display: none;
  }
}
</style>

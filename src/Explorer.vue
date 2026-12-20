<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, shallowRef, useTemplateRef } from 'vue'
import {
  ChevronRight,
  ChevronDown,
  CopyMinus,
  RefreshCw,
  GitBranch,
  Files,
  Pencil,
} from '@lucide/vue'
import FileEditor from './FileEditor.vue'
import CodePreview from './CodePreview.vue'
const Markdown = defineAsyncComponent(() => import('./Markdown.vue'))
import { fileIconUrl } from './fileIcons'
import { title, type Project } from './model'
import { parent, type TreeRow } from './explorer'
import { useExplorer } from './useExplorer'
import { useFilesWidth } from './useFilesWidth'

const emit = defineEmits<{ saved: [] }>()
const editing = shallowRef(false)
const fileEditor = useTemplateRef('fileEditor')
const { project } = defineProps<{ project: Project }>()
const {
  rows,
  marks,
  branch,
  gitError,
  selected,
  text,
  readError,
  preview,
  saved,
  toggle,
  collapseAll,
  refresh,
} = useExplorer(project)
const markdownViews = ['Preview', 'Raw'] as const
const markdownView = shallowRef<(typeof markdownViews)[number]>('Preview')
const markdown = computed(() => /\.(md|markdown|mdown|mkd)$/i.test(selected.value ?? ''))
const rendered = computed(
  () => markdown.value && markdownView.value === 'Preview' && !readError.value && !!text.value,
)
const { filesWidth, resizeFiles, resetFilesWidth } = useFilesWidth('explorerFilesWidth')
const tree = useTemplateRef('tree')
const cursor = shallowRef('')
const active = computed(() => rows.value.find((row) => row.path === cursor.value) ?? rows.value[0])

onMounted(() => tree.value?.querySelector('button')?.focus())

const items = computed(() =>
  rows.value.map((row) => {
    const mark = marks.value.get(row.path)
    return {
      ...row,
      mark,
      icon: row.folder ? undefined : fileIconUrl(row.name),
      tooltip: [row.path || project.path, ...(mark?.details ?? [])].join('\n'),
    }
  }),
)

async function choose(row: TreeRow) {
  cursor.value = row.path
  if (row.folder) toggle(row.path)
  else if (row.path !== selected.value) {
    if (fileEditor.value && !(await fileEditor.value.canLeave())) return
    editing.value = false
    void preview(row.path)
  }
}
function navigate(event: KeyboardEvent, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const row = rows.value[index]
  let target = index
  switch (event.key) {
    case 'ArrowDown':
      target++
      break
    case 'ArrowUp':
      target--
      break
    case 'Home':
      target = 0
      break
    case 'End':
      target = rows.value.length - 1
      break
    case 'ArrowLeft':
      if (row.expanded) toggle(row.path)
      else target = rows.value.findIndex((item) => item.path === parent(row.path))
      break
    case 'ArrowRight':
      if (row.folder && !row.expanded) toggle(row.path)
      else if (rows.value[index + 1]?.depth > row.depth) target++
      break
    default:
      return
  }
  event.preventDefault()
  tree.value?.querySelectorAll('button')[target]?.focus()
}
function didSave(source: string) {
  saved(source)
  emit('saved')
}
defineExpose({ refresh, fileEditor })
</script>

<template>
  <header class="heading" data-tauri-drag-region>
    <span class="muted ellipsis" :title="project.path">{{ title(project) }}</span>
    <ChevronRight />
    <b>Explorer</b>
    <span class="spacer" data-tauri-drag-region />
    <span v-if="branch" class="branch muted ellipsis" :title="branch"
      ><GitBranch /> {{ branch }}</span
    >
    <span v-if="gitError" class="muted ellipsis" :title="gitError">Git status unavailable</span>
    <button title="Collapse all folders" aria-label="Collapse all folders" @click="collapseAll">
      <CopyMinus />
    </button>
    <button title="Refresh Explorer" aria-label="Refresh Explorer" @click="refresh">
      <RefreshCw />
    </button>
  </header>
  <div class="review">
    <aside
      ref="tree"
      class="files tree"
      role="tree"
      :aria-label="title(project)"
      :style="{ width: filesWidth && filesWidth + 'px' }"
    >
      <template v-for="(row, index) in items" :key="row.path">
        <button
          class="entry"
          role="treeitem"
          :class="{ root: !row.depth, folder: row.folder }"
          :style="{ paddingLeft: 6 + row.depth * 15 + 'px' }"
          :data-status="row.mark?.status"
          :aria-level="row.depth + 1"
          :aria-selected="row.path === selected && !row.folder"
          :aria-expanded="row.expanded"
          :aria-label="[row.name, ...(row.mark?.details ?? [])].join(', ')"
          :title="row.tooltip"
          :tabindex="active.path === row.path ? 0 : -1"
          @focus="cursor = row.path"
          @click="choose(row)"
          @keydown="navigate($event, index)"
        >
          <component
            v-if="row.folder"
            :is="row.expanded ? ChevronDown : ChevronRight"
            aria-hidden="true"
          />
          <img v-else class="file-icon" :src="row.icon" alt="" draggable="false" />
          <span class="ellipsis">{{ row.name }}</span>
          <span class="spacer" />
          <span v-if="row.mark" class="badge" aria-hidden="true">{{
            row.folder ? '' : row.mark.status
          }}</span>
        </button>
        <div
          v-if="row.message"
          class="message muted"
          :style="{ paddingLeft: 28 + row.depth * 15 + 'px' }"
        >
          {{ row.message }}
        </div>
      </template>
    </aside>
    <div
      class="divider"
      title="Drag to resize · Double-click to reset"
      @pointerdown="resizeFiles"
      @dblclick="resetFilesWidth"
    ></div>
    <div v-if="selected" class="review-body">
      <FileEditor
        v-if="editing"
        ref="fileEditor"
        :project-id="project.id"
        :path="selected"
        :disk="text"
        :read-error="readError"
        @saved="didSave"
        @refresh="refresh"
        @close="editing = false"
      />
      <template v-else>
        <div class="file-heading">
          <span class="ellipsis" :title="selected">{{ selected }}</span>
          <span class="spacer" />
          <div v-if="markdown" class="segments" aria-label="Markdown view">
            <button
              v-for="item in markdownViews"
              :key="item"
              :class="{ selected: markdownView === item }"
              :aria-pressed="markdownView === item"
              @click="markdownView = item"
            >
              {{ item }}
            </button>
          </div>
          <button v-if="text !== undefined && !readError" class="secondary" @click="editing = true">
            <Pencil />Edit
          </button>
        </div>
        <Markdown
          v-if="rendered"
          :key="selected"
          :root="project.path"
          :file="{ path: selected, status: '', staged: false, key: selected }"
          :source="text!"
        />
        <CodePreview v-else :path="selected" :text="text" :error="readError" />
      </template>
    </div>
    <div v-else class="empty"><Files />Select a file to preview it</div>
  </div>
  <footer>
    <span class="ellipsis">{{ project.path }}</span>
    <span class="spacer" />
    <span v-if="selected && marks.has(selected)" class="ellipsis">{{
      marks.get(selected)?.details.join(' · ')
    }}</span>
  </footer>
</template>

<style scoped>
.tree {
  width: min(27vw, 340px);
  padding-block: 6px 16px;
}
.entry {
  display: flex;
  width: 100%;
  height: 25px;
  gap: 6px;
  padding-right: 10px;
  font-weight: 400;
  color: #d0d5dc;
  border-radius: 4px;
}
.entry.root {
  font-weight: 600;
  height: 31px;
}
.entry:not([data-status]):hover:enabled {
  color: #eef1f5;
}
.entry[aria-selected='true'] {
  background: #ffffff13;
}
.entry:focus-visible {
  outline-offset: -1px;
}
.folder svg {
  color: var(--muted);
}
.tree .entry[data-status] {
  color: #74d69d;
}
.tree .entry:is([data-status='M'], [data-status='T']) {
  color: #edb75c;
}
.tree .entry[data-status='R'] {
  color: #69cdf3;
}
.tree .entry:is([data-status='D'], [data-status='!']) {
  color: #f87588;
}
.badge {
  flex: none;
  font: 600 11px var(--mono);
}
.folder .badge {
  background: currentColor;
  opacity: 0.52;
  border-radius: 50%;
  width: 6px;
  height: 6px;
}
.message {
  overflow-wrap: anywhere;
  padding-block: 5px;
}
</style>

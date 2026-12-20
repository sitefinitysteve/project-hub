<script setup lang="ts">
import { computed, nextTick, shallowReactive, shallowRef, useTemplateRef, watch } from 'vue'
import { ChevronDown, ChevronRight, FolderTree, List, Minus, Plus } from '@lucide/vue'
import { changeTree, fileRow } from './changeTree'
import { parent } from './explorer'
import { fileIconUrl } from './fileIcons'
import { summarize, type Stats } from './gitStats'
import LineCounts from './LineCounts.vue'
import { basename, type Change } from './model'

const props = defineProps<{ files: Change[]; selected?: string; busy: boolean; stats?: Stats }>()
const emit = defineEmits<{ choose: [file: Change]; toggle: [file: Change] }>()
const pane = useTemplateRef('pane')
const tree = shallowRef(localStorage.getItem('changesFileView') === 'tree')
const hidden = shallowReactive(new Set<boolean>())
const stagedFolders = shallowReactive(new Set<string>())
const workingFolders = shallowReactive(new Set<string>())
const folders = (staged: boolean) => (staged ? stagedFolders : workingFolders)
const groups = computed(() =>
  [true, false].map((staged) => {
    const items = props.files.filter((f) => f.staged === staged)
    return {
      staged,
      name: staged ? 'Staged' : 'Changes',
      count: items.length,
      items,
      rows: tree.value ? changeTree(items, folders(staged)) : items.map((f) => fileRow(f)),
    }
  }),
)
const sections = computed(() =>
  groups.value.map((group) => ({ ...group, totals: summarize(group.items, props.stats) })),
)
function toggle<T>(set: Set<T>, key: T) {
  if (set.has(key)) set.delete(key)
  else set.add(key)
}
watch(tree, (value) => localStorage.setItem('changesFileView', value ? 'tree' : 'list'))
watch([() => props.selected, tree], async ([key]) => {
  if (!key) return
  const staged = key.startsWith('+')
  hidden.delete(staged)
  for (let dir = parent(key.slice(1)); dir; dir = parent(dir)) folders(staged).delete(dir)
  await nextTick()
  pane.value?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' })
})

function navigate(event: KeyboardEvent) {
  if (
    !tree.value ||
    !event.key.startsWith('Arrow') ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  const button = event.target as HTMLButtonElement
  if (!button.hasAttribute('data-depth')) return
  const buttons = Array.from(pane.value!.querySelectorAll<HTMLButtonElement>('[data-depth]'))
  const index = buttons.indexOf(button)
  const depth = Number(button.dataset.depth)
  const expanded = button.getAttribute('aria-expanded')
  let target = index
  switch (event.key) {
    case 'ArrowUp':
      target--
      break
    case 'ArrowDown':
      target++
      break
    case 'ArrowLeft':
      if (expanded === 'true') button.click()
      else if (depth >= 0) {
        target--
        while (target > 0 && Number(buttons[target].dataset.depth) >= depth) target--
      }
      break
    case 'ArrowRight':
      if (expanded === 'false') button.click()
      else if (Number(buttons[index + 1]?.dataset.depth) > depth) target++
      break
    default:
      return
  }
  event.preventDefault()
  buttons[target]?.focus()
}
</script>

<template>
  <aside ref="pane" class="files" aria-label="Changed files" @keydown="navigate">
    <div class="toolbar">
      <div class="segments" role="group" aria-label="Changed files view">
        <button :class="{ selected: !tree }" :aria-pressed="!tree" @click="tree = false">
          <List />List
        </button>
        <button :class="{ selected: tree }" :aria-pressed="tree" @click="tree = true">
          <FolderTree />Tree
        </button>
      </div>
    </div>
    <section v-for="group in sections" :key="group.name">
      <button
        class="group"
        data-depth="-1"
        :aria-expanded="!hidden.has(group.staged)"
        @click="toggle(hidden, group.staged)"
      >
        <component :is="hidden.has(group.staged) ? ChevronRight : ChevronDown" />{{ group.name }}
        <span class="group-size">{{ group.count }}</span><span class="spacer" />
        <LineCounts v-if="group.count && files.length !== group.count" :lines="group.totals" />
      </button>
      <template v-if="!hidden.has(group.staged)">
        <template v-for="row in group.rows" :key="row.key">
          <button
            v-if="row.folder"
            class="folder"
            :style="{ '--depth': row.depth }"
            :title="row.path"
            :aria-expanded="row.expanded"
            :data-depth="row.depth"
            @click="toggle(folders(group.staged), row.path)"
          >
            <component :is="row.expanded ? ChevronDown : ChevronRight" />
            <span class="ellipsis">{{ row.name }}</span><span class="spacer" />
            <small>{{ row.count }}</small><span class="mark" :class="'status-' + row.status" />
          </button>
          <div v-else class="file row" :class="{ chosen: selected === row.key }">
            <button
              :style="{ '--depth': row.depth }"
              :data-depth="row.depth"
              @click="emit('choose', row.file)"
              :title="(row.file.original ? row.file.original + ' → ' : '') + row.file.path"
            >
              <img class="file-icon" :src="fileIconUrl(row.file.path)" alt="" draggable="false" />
              <span class="filename">
                <span class="ellipsis">{{ basename(row.file.path) }}</span>
                <small v-if="!tree" class="ellipsis">{{
                  row.file.path.slice(0, row.file.path.lastIndexOf('/') + 1)
                }}</small>
              </span>
              <LineCounts v-if="row.file.status !== '!'" :lines="stats?.[row.key]" />
            </button>
            <button
              :disabled="busy || row.file.status === '!'"
              @click="emit('toggle', row.file)"
              class="file-action"
              :class="'status-' + row.file.status"
              :title="
                row.file.status === '!'
                  ? 'Resolve conflict in your editor'
                  : row.file.staged
                    ? 'Unstage file'
                    : 'Stage file'
              "
            >
              <b>{{ row.file.status }}</b><component
                v-if="row.file.status !== '!'"
                :is="row.file.staged ? Minus : Plus"
              />
            </button>
          </div>
        </template>
      </template>
    </section>
  </aside>
</template>

<style scoped>
.files {
  scroll-padding-top: 40px;
}
.toolbar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  height: 38px;
  margin-inline: -7px;
  padding-inline: 10px;
  background: var(--base);
  border-bottom: 1px solid var(--edge);
}
.folder {
  width: 100%;
  height: 27px;
  padding-right: 9px;
  padding-left: min(7px + var(--depth) * 14px, 100% - 125px);
  font-size: 12px;
  color: #d0d5dc;
}
.folder svg {
  color: var(--muted);
  width: 12px;
}
.folder small {
  font-variant-numeric: tabular-nums;
  font-size: 11px;
}
.mark {
  background: currentColor;
  opacity: 0.75;
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.mark:is(.status-A, .status-U, .status-C) {
  color: #74d69d;
}
.mark.status-T {
  color: #edb75c;
}
.mark[class~='status-!'] {
  color: #f87588;
}
.group-size {
  font-weight: 500;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}
.file {
  height: auto;
}
.file > button:first-child {
  padding-left: min(10px + var(--depth) * 14px, 100% - 125px);
}
.filename {
  display: flex;
  flex: 1;
  gap: 6px;
  min-width: 0;
}
.group,
.file > button:first-child {
  container-type: inline-size;
  flex-wrap: wrap;
  row-gap: 1px;
}
.file .counts {
  font-size: 11px;
}
@container (max-width: 165px) {
  .counts {
    flex-basis: 100%;
    padding-left: 22px;
  }
}
</style>

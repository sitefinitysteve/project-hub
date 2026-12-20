<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Folder, Terminal, FolderOpen, Plus, X, Download, Check } from '@lucide/vue'
import { open } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import {
  basename,
  title,
  alreadySaved,
  imported,
  newCommand,
  type Manifest,
  type Project,
  type CommandSpec,
} from './model'
const props = defineProps<{
  project: Project
  mode: 'edit' | 'rename' | 'import'
  command?: CommandSpec
  initial?: Manifest[]
  windows: boolean
}>()
const emit = defineEmits<{ save: [Partial<Project>]; close: [] }>()
const view = ref(props.mode)
const alias = ref(title(props.project))
const draft = ref(
  props.command ? { ...props.command, patterns: [...props.command.patterns] } : newCommand(),
)
const pattern = ref(''),
  search = ref('')
const catalog = ref<Manifest[]>(props.initial ?? []),
  loading = ref(false)
const selected = ref(new Set<string>())
const nameInput = ref<HTMLInputElement>()
const heading = computed(() =>
  view.value === 'import'
    ? 'Import Scripts'
    : view.value === 'rename'
      ? 'Rename Project'
      : props.command
        ? 'Edit Command'
        : 'Add Command',
)
function addPattern() {
  const p = pattern.value.trim()
  if (p && !draft.value.patterns.includes(p)) draft.value.patterns.push(p)
  pattern.value = ''
}
async function browse() {
  const folder = await open({ directory: true, defaultPath: props.project.path })
  if (folder) draft.value.directory = folder
}
async function scan() {
  view.value = 'import'
  if (props.initial) return
  loading.value = true
  try {
    catalog.value = await invoke('discover', { path: props.project.path })
  } finally {
    loading.value = false
  }
}
const keyOf = (m: Manifest, key: string) => JSON.stringify([m.file, m.directory, key])
const groups = computed(() =>
  catalog.value.map((m) => ({
    m,
    rows: m.scripts.map(([name, body]) => ({
      name,
      body,
      saved: alreadySaved(props.project, m, name, props.windows),
      key: keyOf(m, name),
    })),
  })),
)
function matches(text: string) {
  return text.toLowerCase().includes(search.value.toLowerCase())
}
const visible = computed(() =>
  groups.value
    .map(({ m, rows }) => ({
      m,
      rows: rows.filter((r) => matches([m.file, m.directory, m.runner, r.name, r.body].join(' '))),
    }))
    .filter((g) => g.rows.length),
)
const choices = computed(() =>
  groups.value.flatMap((g) =>
    g.rows
      .filter((r) => !r.saved && selected.value.has(r.key))
      .map((r) => ({ m: g.m, key: r.name })),
  ),
)
function submit() {
  if (view.value === 'rename') {
    const name = alias.value.trim()
    emit('save', { alias: name === basename(props.project.path) ? null : name || null })
  } else if (view.value === 'import') {
    if (choices.value.length)
      emit('save', {
        commands: [
          ...props.project.commands,
          ...choices.value.map((c) => imported(c.m, c.key, props.windows)),
        ],
      })
  } else {
    addPattern()
    const c = {
      ...draft.value,
      name: draft.value.name.trim(),
      directory: draft.value.directory.trim(),
    }
    if (!c.name || !c.script.trim()) return
    emit('save', {
      commands: props.command
        ? props.project.commands.map((old) => (old.id === c.id ? c : old))
        : [...props.project.commands, c],
    })
  }
}
onMounted(() => {
  nameInput.value?.select()
  if (view.value === 'import') void scan()
})
</script>
<template>
  <form class="modal" :class="{ narrow: view === 'rename' }" @submit.prevent="submit">
    <header>
      <div class="stamp">
        <component :is="view === 'import' ? Download : view === 'rename' ? Folder : Terminal" />
      </div>
      <h2>{{ heading }}</h2>
      <div class="spacer" />
      <Folder /><span class="muted ellipsis" :title="project.path">{{
        view === 'rename' ? basename(project.path) : title(project)
      }}</span>
    </header>
    <div class="formbody" v-if="view === 'rename'">
      <label
        >Display name<input ref="nameInput" v-model="alias" :placeholder="basename(project.path)"
      /></label>
      <small>Only the name in Project Hub changes. Your folder stays in place.</small>
    </div>
    <div class="formbody" v-else-if="view === 'edit'">
      <label
        >Name<input ref="nameInput" v-model="draft.name" placeholder="Dev Environment"
      /></label>
      <label
        >Command<textarea
          v-model="draft.script"
          :placeholder="windows ? 'npm run dev' : 'php artisan dev'"
          rows="2"
          spellcheck="false"
        ></textarea>
      </label>
      <label
        >Working directory
        <div class="inline">
          <input class="mono" :placeholder="project.path" v-model="draft.directory" /><button
            type="button"
            class="secondary"
            @click="browse"
          >
            <FolderOpen />Choose…
          </button>
        </div></label
      >
      <hr />
      <label class="option"
        ><div>Auto-start<small>Run when Project Hub opens.</small></div>
        <input type="checkbox" role="switch" v-model="draft.autoStart"
      /></label>
      <label class="option"
        ><div>Auto-restart<small>Restart after exit unless stopped manually.</small></div>
        <input type="checkbox" role="switch" v-model="draft.autoRestart"
      /></label>
      <div class="option">
        Notifications
        <div class="segments">
          <button
            type="button"
            v-for="level in ['All', 'Important', 'None'] as const"
            :class="{ selected: draft.notifications === level }"
            @click="draft.notifications = level"
          >
            {{ level }}
          </button>
        </div>
      </div>
      <hr />
      <label
        >File watching<small>Restart when matching files change in the working directory.</small>
        <div class="inline">
          <input
            class="mono"
            placeholder="src/**/*.ts"
            v-model="pattern"
            @keydown.enter.prevent="addPattern"
          /><button type="button" class="secondary" :disabled="!pattern.trim()" @click="addPattern">
            <Plus />Add
          </button>
        </div></label
      >
      <div class="inline wrap" v-if="draft.patterns.length">
        <button
          type="button"
          v-for="(p, i) in draft.patterns"
          class="secondary mono"
          @click="draft.patterns.splice(i, 1)"
        >
          {{ p }}<X />
        </button>
      </div>
    </div>
    <div v-else class="formbody imports">
      <input v-model="search" placeholder="Filter scripts" aria-label="Filter scripts" />
      <div class="empty" v-if="!visible.length">
        {{
          loading
            ? 'Reading scripts…'
            : catalog.length
              ? 'No matching scripts'
              : 'No scripts found in package.json or composer.json.'
        }}
      </div>
      <section v-for="{ m, rows } in visible">
        <div class="option">
          <b class="ellipsis">{{ [m.directory, m.file].filter(Boolean).join('/') }}</b><select
            aria-label="Package manager"
            v-if="m.file === 'package.json'"
            v-model="m.runner"
          >
            <option v-for="runner in ['npm', 'bun', 'pnpm', 'yarn']">{{ runner }}</option>
          </select>
        </div>
        <label v-for="r in rows" class="script" :key="r.key"
          ><input type="checkbox" v-model="selected" :value="r.key" :disabled="r.saved" />
          <div class="ellipsis">
            <b>{{ r.name }}</b><small class="mono ellipsis" :title="r.body">{{ r.body }}</small>
          </div>
          <span class="spacer" /><small v-if="r.saved">Added</small></label
        >
      </section>
    </div>
    <footer>
      <button type="button" v-if="view === 'rename'" @click="alias = basename(project.path)">
        Use Folder Name
      </button>
      <button type="button" v-else-if="view === 'edit' && !command" @click="scan">
        <Download />Import Scripts…
      </button>
      <small v-else>{{
        view === 'import' ? 'Scripts stay stopped until you run them.' : 'Stored locally'
      }}</small>
      <span class="spacer" />
      <button type="button" class="secondary" @click="emit('close')">Cancel</button>
      <button
        class="primary"
        :disabled="
          view === 'import'
            ? !choices.length
            : view === 'edit' && (!draft.script.trim() || !draft.name.trim())
        "
      >
        <Check />{{
          view === 'import'
            ? 'Import ' + (choices.length || '')
            : view === 'edit' && !command
              ? 'Add Command'
              : 'Save'
        }}
      </button>
    </footer>
  </form>
</template>

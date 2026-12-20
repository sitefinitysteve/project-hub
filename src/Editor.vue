<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { Folder, Terminal, FolderOpen, Plus, X, Download, Check } from '@lucide/vue'
import { open } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import {
  basename,
  title,
  commandKey,
  imported,
  newCommand,
  type Manifest,
  type Project,
  type CommandSpec,
} from './model'
import { dependencyError, serviceError } from './services'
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
draft.value.dependencies = [...(props.command?.dependencies ?? [])]
const others = computed(() => props.project.commands.filter((c) => c.id !== draft.value.id))
const serviceIssue = computed(
  () => serviceError(draft.value) || dependencyError(draft.value, props.project.commands),
)
const showService = !!(
  serviceIssue.value ||
  draft.value.serviceUrl ||
  draft.value.description ||
  draft.value.readyText ||
  draft.value.dependencies.length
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
const groups = computed(() => {
  const keyOf = (c: CommandSpec) => commandKey(props.project.path, c)
  const saved = new Set(props.project.commands.map(keyOf))
  return catalog.value.map((m) => ({
    m,
    rows: m.scripts.map((entry, index) => {
      const [name, body] = entry
      const command = imported(m, entry, props.windows)
      const key = keyOf(command)
      return {
        name,
        body,
        command,
        key,
        id: JSON.stringify([m.file, m.directory, index]),
        saved: saved.has(key),
      }
    }),
  }))
})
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
const choices = computed(() => {
  const picked = new Map<string, CommandSpec>()
  for (const { rows } of groups.value) {
    for (const row of rows) {
      if (!row.saved && selected.value.has(row.id) && !picked.has(row.key))
        picked.set(row.key, row.command)
    }
  }
  return picked
})
function submit() {
  if (view.value === 'rename') {
    const name = alias.value.trim()
    emit('save', { alias: name === basename(props.project.path) ? null : name || null })
  } else if (view.value === 'import') {
    if (choices.value.size)
      emit('save', {
        commands: [...props.project.commands, ...choices.value.values()],
      })
  } else {
    addPattern()
    const c = {
      ...draft.value,
      name: draft.value.name.trim(),
      directory: draft.value.directory.trim(),
    }
    if (!c.name || !c.script.trim() || serviceIssue.value) return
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
      <details class="service" :open="showService">
        <summary>Service &amp; dependencies</summary>
        <label
          >Description<input v-model.trim="draft.description" placeholder="Processes queued emails"
        /></label>
        <label
          >Service URL<input v-model.trim="draft.serviceUrl" placeholder="http://localhost:8000"
        /></label>
        <label
          >Health check path<input v-model.trim="draft.healthPath" placeholder="/health" />
          <small>Checks for an HTTP 2xx response while the command runs.</small></label
        >
        <label
          >Ready when output contains<input
            v-model="draft.readyText"
            placeholder="Server running"
          />
          <small>If you set both checks, both must pass.</small></label
        >
        <template v-if="others.length">
          <p>Start these commands first</p>
          <label v-for="other in others" :key="other.id" class="option"
            ><span class="ellipsis" :title="other.script">{{ other.name }}</span
            ><input type="checkbox" v-model="draft.dependencies" :value="other.id"
          /></label>
        </template>
        <small v-if="serviceIssue" role="alert">{{ serviceIssue }}</small>
      </details>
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
              : 'No scripts found in T3 Code, package.json or composer.json.'
        }}
      </div>
      <section v-for="{ m, rows } in visible" :key="m.directory + m.file">
        <div class="option">
          <b class="ellipsis">{{ [m.directory, m.file].filter(Boolean).join('/') }}</b><select
            aria-label="Package manager"
            v-if="m.file === 'package.json'"
            v-model="m.runner"
          >
            <option v-for="runner in ['npm', 'bun', 'pnpm', 'yarn']">{{ runner }}</option>
          </select>
        </div>
        <label v-for="r in rows" class="script" :key="r.id"
          ><input
            type="checkbox"
            v-model="selected"
            :value="r.id"
            :disabled="r.saved || (choices.has(r.key) && !selected.has(r.id))"
          />
          <div class="ellipsis">
            <b>{{ r.name }}</b><small class="mono ellipsis" :title="r.body">{{ r.body }}</small>
          </div>
          <span class="spacer" /><small v-if="r.saved">Added</small>
          <small v-else-if="choices.has(r.key) && !selected.has(r.id)"
            >Selected elsewhere</small
          ></label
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
            ? !choices.size
            : view === 'edit' && (!draft.script.trim() || !draft.name.trim() || !!serviceIssue)
        "
      >
        <Check />{{
          view === 'import'
            ? 'Import ' + (choices.size || '')
            : view === 'edit' && !command
              ? 'Add Command'
              : 'Save'
        }}
      </button>
    </footer>
  </form>
</template>

<style scoped>
.service summary {
  cursor: pointer;
}
.service label,
.service p {
  margin-top: 12px;
}
.service [role='alert'] {
  color: #ffae9c;
  margin-top: 10px;
}
</style>

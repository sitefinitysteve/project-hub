<script setup lang="ts">
import { computed, onMounted, reactive, shallowRef, useTemplateRef } from 'vue'
import { copyPreview } from './clipboard'
import { invoke } from '@tauri-apps/api/core'
import { Check, Copy, Plug } from '@lucide/vue'
import { accessKey, accessOf, connectionPrompt, type Access } from './agents'
import { title, type Project } from './model'

const props = defineProps<{ projects: Project[] }>()
const emit = defineEmits<{ close: []; save: [] }>()
const modes = reactive(new Map(props.projects.map((p) => [p.id, accessOf(p)])))
const shared = computed(() => [...modes.values()].some((mode) => mode !== 'off'))
const manual = shallowRef(false)
const clients = ['Codex', 'Claude Code', 'Cursor', 'CLI']
const client = shallowRef(clients[0])
const path = shallowRef('')
const copied = shallowRef('')
const error = shallowRef('')
const snippet = computed(() => {
  if (!path.value) return ''
  if (!manual.value) return connectionPrompt(path.value)
  const exe = JSON.stringify(path.value)
  const shell = "'" + path.value.replaceAll("'", "'\\''") + "'"
  switch (client.value) {
    case 'Codex':
      return '[mcp_servers.project_hub]\ncommand = ' + exe + '\nargs = ["mcp"]'
    case 'CLI':
      return (
        (navigator.userAgent.includes('Windows')
          ? "& '" + path.value.replaceAll("'", "''") + "'"
          : shell) + ' projects --json'
      )
    default:
      return JSON.stringify(
        { mcpServers: { project_hub: { command: path.value, args: ['mcp'] } } },
        null,
        2,
      )
  }
})
const hint = computed(() =>
  client.value === 'CLI'
    ? 'Run this in your terminal. Add the folder containing ph to PATH to use it by name.'
    : client.value === 'Codex'
      ? 'Add this to ~/.codex/config.toml.'
      : client.value === 'Cursor'
        ? 'Merge this into ~/.cursor/mcp.json.'
        : 'Merge this into your project’s .mcp.json. Keep machine-specific paths out of Git.',
)
onMounted(async () => {
  try {
    path.value = await invoke('agent_path')
  } catch (e) {
    error.value = String(e)
  }
})
function setMode(id: string, e: Event) {
  if (e.target instanceof HTMLSelectElement) {
    const value = e.target.value
    if (value === 'read' || value === 'control' || value === 'off') modes.set(id, value)
  }
}
function save() {
  for (const p of props.projects) {
    const mode: Access = modes.get(p.id) ?? 'off'
    if (mode === 'off') localStorage.removeItem(accessKey(p))
    else localStorage.setItem(accessKey(p), mode)
  }
  emit('save')
}
const preview = useTemplateRef('preview')
async function copy() {
  const text = snippet.value
  error.value = ''
  try {
    await copyPreview(preview.value)
    copied.value = text
  } catch (e) {
    error.value = String(e)
  }
}
</script>
<template>
  <form class="modal" role="dialog" aria-labelledby="agent-title" @submit.prevent="save">
    <header>
      <div class="stamp"><Plug /></div>
      <h2 id="agent-title">AI Agents</h2>
    </header>
    <div class="formbody">
      <div>
        Project access<small
          >Read-only shares paths, status, Git changes and terminal output with local clients. Logs
          may contain secrets. Control also lets clients run, stop and restart any saved command and
          its dependencies.</small
        >
      </div>
      <small v-if="!projects.length">Add a project to enable access.</small>
      <label v-for="p in projects" :key="p.id" class="option">
        <div class="ellipsis">
          {{ title(p) }}<small class="ellipsis" :title="p.path">{{ p.path }}</small>
        </div>
        <select :value="modes.get(p.id)" @change="setMode(p.id, $event)">
          <option value="off">Off</option>
          <option value="read">Read-only</option>
          <option value="control">Control</option>
        </select>
      </label>
      <hr />
      <div class="option">
        Connect a client
        <div class="segments">
          <button
            type="button"
            :class="{ selected: !manual }"
            :aria-pressed="!manual"
            @click="manual = false"
          >
            Tell your agent
          </button>
          <button
            type="button"
            :class="{ selected: manual }"
            :aria-pressed="manual"
            @click="manual = true"
          >
            Manual setup
          </button>
        </div>
      </div>
      <template v-if="manual">
        <div class="segments">
          <button
            type="button"
            v-for="item in clients"
            :key="item"
            :class="{ selected: client === item }"
            :aria-pressed="client === item"
            @click="client = item"
          >
            {{ item }}
          </button>
        </div>
        <small>{{ hint }} Keep Project Hub open while connected.</small>
      </template>
      <small v-else>
        <template v-if="!shared">Set a project to Read-only first. </template>
        Copy the prompt, click Save, then paste it into your agent’s chat on this computer. Keep
        Project Hub open during the test.
      </small>
      <textarea
        :key="snippet"
        ref="preview"
        :value="snippet"
        readonly
        :rows="manual ? 5 : 8"
        :aria-label="manual ? 'Client setup' : 'Agent prompt'"
        :class="{ prompt: !manual }"
        spellcheck="false"
      ></textarea>
      <small v-if="error" role="alert">{{ error }}</small>
    </div>
    <footer>
      <button type="button" @click="copy" :disabled="!path">
        <Check v-if="copied && copied === snippet" /><Copy v-else />
        {{
          copied && copied === snippet ? 'Copied' : manual ? 'Copy setup' : 'Copy prompt'
        }}</button
      ><span class="spacer" /><button type="button" class="secondary" @click="emit('close')">
        Cancel</button
      ><button class="primary"><Check />Save</button>
    </footer>
  </form>
</template>
<style scoped>
.formbody > .segments {
  align-self: flex-start;
}
textarea {
  flex: none;
}
.prompt {
  font-family: inherit;
  overflow-wrap: anywhere;
}
</style>

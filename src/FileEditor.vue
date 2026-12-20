<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { Save } from '@lucide/vue'
import type { openEditor } from './monaco'

const props = defineProps<{ projectId: string; path: string; disk?: string; readError: string }>()
const emit = defineEmits<{ close: []; saved: [text: string]; refresh: [] }>()
const host = useTemplateRef('host')
const original = shallowRef(props.disk ?? '')
const version = shallowRef(0)
const savedVersion = shallowRef(0)
const saving = shallowRef(false)
const error = shallowRef('')
const dirty = computed(() => version.value !== savedVersion.value)
const conflict = computed(
  () => !saving.value && (!!props.readError || props.disk !== original.value),
)
const shortcut = navigator.userAgent.includes('Windows') ? 'Ctrl+S' : '⌘S'
let editor: ReturnType<typeof openEditor> | undefined
let confirming = false

onMounted(async () => {
  try {
    const { openEditor } = await import('./monaco')
    if (!host.value) return
    editor = openEditor(host.value, props.path, original.value, (v) => (version.value = v))
    savedVersion.value = version.value = editor.version()
  } catch (e) {
    error.value = 'Could not load the editor. ' + String(e)
  }
})
onBeforeUnmount(() => editor?.dispose())

async function save() {
  if (!editor || !dirty.value || saving.value || conflict.value || confirming) return
  const text = editor.text()
  const snapshot = version.value
  saving.value = true
  error.value = ''
  try {
    await invoke('save_text', {
      id: props.projectId,
      path: props.path,
      original: original.value,
      text,
    })
    original.value = text
    savedVersion.value = snapshot
    emit('saved', text)
  } catch (e) {
    error.value = String(e)
    emit('refresh')
  } finally {
    saving.value = false
    editor.focus()
  }
}

async function canLeave() {
  if (saving.value || confirming) return false
  if (!dirty.value) return true
  confirming = true
  try {
    return await confirm('Discard unsaved changes to ' + props.path + '?', {
      title: 'Unsaved changes',
      kind: 'warning',
      okLabel: 'Discard',
      cancelLabel: 'Keep Editing',
    })
  } finally {
    confirming = false
  }
}
async function close() {
  if (await canLeave()) emit('close')
}
defineExpose({ canLeave, save })
</script>

<template>
  <div class="file-heading">
    <span class="ellipsis" :title="path">{{ path }}</span>
    <small v-if="dirty" class="modified">Unsaved</small>
    <span class="spacer" />
    <button :disabled="saving" @click="close">{{ dirty ? 'Cancel' : 'Done' }}</button>
    <button
      class="primary"
      :disabled="!dirty || saving || conflict"
      :title="'Save (' + shortcut + ')'"
      @click="save"
    >
      <Save />{{ saving ? 'Saving…' : 'Save' }}
    </button>
  </div>
  <div v-if="conflict || error" class="warning" role="alert">
    {{
      conflict
        ? (readError || 'File changed on disk.') +
          (dirty
            ? ' Copy your edits before closing to avoid losing them.'
            : ' Close the editor to reload the file.')
        : error
    }}
  </div>
  <div v-if="!version && !error" class="empty">Loading editor…</div>
  <div ref="host" class="editor-host" />
</template>

<style scoped>
.editor-host {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  position: relative;
  user-select: text;
}
.modified,
.warning {
  color: #edb75c;
  font-size: 12px;
}
.warning {
  padding: 9px 14px;
  background: #edb75c10;
  overflow-wrap: anywhere;
}
</style>

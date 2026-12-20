<script setup lang="ts">
import { shallowRef, useTemplateRef } from 'vue'
import { copyPreview } from './clipboard'
import { Copy } from '@lucide/vue'
import { title } from './model'
import { sessions } from './sessions'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ close: []; copied: [] }>()
const s = sessions.get(props.id)!
const c = s.command
const text = shallowRef(
  [
    'Project: ' + title(s.project),
    'Project folder: ' + s.project.path,
    'Command: ' + c.name,
    c.description,
    'Working directory: ' + (c.directory || s.project.path),
    'Script: ' + c.script,
    c.serviceUrl && 'Service: ' + c.serviceUrl,
    'Status: ' +
      [s.phase, s.readiness, s.exitCode === null && s.reason].filter(Boolean).join(' · '),
    s.exitCode !== null && 'Exit code: ' + s.exitCode,
    '\nRecent output:\n' + s.logs(),
  ]
    .filter(Boolean)
    .join('\n'),
)
const preview = useTemplateRef('preview')
async function copy() {
  await copyPreview(preview.value)
  emit('copied')
}
</script>
<template>
  <form class="modal" role="dialog" aria-labelledby="context-title" @submit.prevent="copy">
    <header>
      <div class="stamp"><Copy /></div>
      <h2 id="context-title">Copy Context for AI</h2>
    </header>
    <div class="formbody">
      <label
        >Review and remove sensitive details before copying.
        <textarea ref="preview" v-model="text" spellcheck="false" rows="17"></textarea></label
      ><small>Includes up to 100 recent lines. Nothing is sent to an AI service.</small>
    </div>
    <footer>
      <span class="spacer" /><button type="button" class="secondary" @click="emit('close')">
        Cancel</button
      ><button class="primary" :disabled="!text.trim()"><Copy />Copy</button>
    </footer>
  </form>
</template>

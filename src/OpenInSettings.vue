<script setup lang="ts">
import { reactive } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { Check, ExternalLink, Folder, RotateCcw } from '@lucide/vue'
import { appName, appTargets, title, type Project } from './model'

const props = defineProps<{ project: Project; windows: boolean }>()
type Target = (typeof appTargets)[number]
type Apps = Pick<Project, Target>
const emit = defineEmits<{ save: [apps: Apps]; close: [] }>()
const draft = reactive<Apps>({
  editorApp: props.project.editorApp ?? null,
  fileManagerApp: props.project.fileManagerApp ?? null,
})
const labels = { editorApp: 'Editor', fileManagerApp: 'File manager' }
async function choose(target: Target) {
  const path = await open({
    title: 'Choose ' + labels[target].toLowerCase(),
    defaultPath: props.windows ? draft[target] || undefined : '/Applications',
    filters: [{ name: 'Applications', extensions: [props.windows ? 'exe' : 'app'] }],
  })
  if (path) draft[target] = path
}
</script>

<template>
  <form
    class="modal narrow"
    role="dialog"
    aria-labelledby="apps-heading"
    @submit.prevent="emit('save', draft)"
  >
    <header>
      <div class="stamp"><ExternalLink /></div>
      <h2 id="apps-heading">Configure Open In</h2>
      <span class="spacer" />
      <Folder /><span class="muted ellipsis" :title="project.path">{{ title(project) }}</span>
    </header>
    <div class="formbody">
      <div v-for="target in appTargets" :key="target" class="option">
        <div class="ellipsis" :title="draft[target] || undefined">
          {{ labels[target] }}
          <small class="ellipsis"
            >{{ appName(draft, target, windows) }}{{ draft[target] ? '' : ' (default)' }}</small
          >
        </div>
        <div class="inline">
          <button
            v-if="draft[target]"
            type="button"
            :title="'Reset ' + labels[target].toLowerCase() + ' to default'"
            @click="draft[target] = null"
          >
            <RotateCcw />Reset
          </button>
          <button
            type="button"
            class="secondary"
            :aria-label="'Choose ' + labels[target].toLowerCase()"
            @click="choose(target)"
          >
            Choose…
          </button>
        </div>
      </div>
    </div>
    <footer>
      <small>Only for this project</small>
      <span class="spacer" />
      <button type="button" class="secondary" @click="emit('close')">Cancel</button>
      <button class="primary"><Check />Save</button>
    </footer>
  </form>
</template>

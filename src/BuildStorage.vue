<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, useTemplateRef, watch, shallowRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  HardDrive,
  FolderOpen,
  Trash2,
  RefreshCw,
  LockKeyhole,
  Package,
  Layers,
  CircleHelp,
} from '@lucide/vue'
import { displayBytes, total, outputGroups, type Usage } from './builds'
import { title, type Project } from './model'
const props = defineProps<{
  project: Project
  usage: Usage
  active: boolean
  windows: boolean
  refreshing: boolean
}>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const cleaning = defineModel<boolean>('cleaning', { required: true })
const dialog = useTemplateRef('dialog')
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
const groups = computed(() => outputGroups(props.usage))
const kinds = {
  artifacts: {
    label: 'Compiled artifacts',
    description: 'Cargo saves this project’s finished programs and libraries here.',
    icon: Package,
  },
  intermediate: {
    label: 'Intermediate build files',
    description: 'Cargo reuses these files to avoid recompiling unchanged code.',
    icon: Layers,
  },
  combined: {
    label: 'Artifacts and intermediate files',
    description: 'Cargo stores programs and libraries alongside cached files for faster builds.',
    icon: Package,
  },
  unverified: {
    label: 'Unverified output folder',
    description:
      'This is Cargo’s default build folder. We couldn’t verify that this project uses it.',
    icon: CircleHelp,
  },
}
const message = shallowRef('')
const cleared = shallowRef('')
watch(
  () => props.usage,
  () => {
    if (cleared.value) {
      message.value = 'Build output deleted.'
      cleared.value = ''
    }
  },
)
async function clean(path: string, bytes: number) {
  if (props.active || cleaning.value) return
  cleaning.value = true
  message.value = ''
  try {
    if (
      !(await confirm(
        'Permanently delete this folder and everything inside it, including binaries and installers?\n\n' +
          path +
          '\n\nStop any external builds first. Cargo will rebuild these files as needed. The next build will take longer.',
        {
          title: 'Delete ' + displayBytes(bytes) + ' of Rust builds?',
          kind: 'warning',
          okLabel: 'Delete Build Output',
        },
      ))
    )
      return
    if (props.active) throw new Error('Stop running commands before deleting build output.')
    await invoke('clean_build', { id: props.project.id, target: path })
    cleared.value = path
    message.value = 'Deleted build output. Updating size…'
    emit('refresh')
  } catch (e) {
    message.value = String(e)
  } finally {
    cleaning.value = false
  }
}
</script>
<template>
  <dialog ref="dialog" class="modal storage" aria-labelledby="build-title" @cancel.prevent>
    <header>
      <div class="stamp"><HardDrive /></div>
      <h2 id="build-title">Rust Builds</h2>
      <span class="slash" aria-hidden="true">/</span>
      <span class="project-name ellipsis" :title="title(project)">{{ title(project) }}</span>
      <span class="spacer" />
      <small
        class="status"
        :class="{ live: usage.live }"
        :title="usage.live ? 'Updates after build activity' : 'Refresh to check disk usage'"
        >{{ refreshing ? 'Refreshing…' : usage.live ? 'Live' : 'Manual' }}</small
      >
      <button
        class="refresh"
        aria-label="Refresh"
        title="Refresh build folders and sizes"
        :disabled="cleaning || refreshing"
        @click="emit('refresh')"
      >
        <RefreshCw />
      </button>
    </header>
    <div class="body">
      <section v-for="group in groups" :key="group.name">
        <h3>{{ group.name }}</h3>
        <div class="folders">
          <article v-for="output in group.outputs" :key="output.path">
            <div class="folder-title">
              <component :is="kinds[output.kind].icon" :class="{ mint: output.inProject }" />
              <strong>{{ kinds[output.kind].label }}</strong>
              <span class="spacer" />
              <b class="size">{{ displayBytes(output.bytes) }}</b>
            </div>
            <p class="description">
              {{ kinds[output.kind].description }}
              <template v-if="output.kind === 'intermediate' && !output.inProject">
                Other projects may also use this cache.
              </template>
            </p>
            <div class="mono path">{{ output.path }}</div>
            <div class="actions">
              <button
                class="reveal"
                :disabled="!output.bytes || cleaning"
                @click="
                  invoke('show_folder', { path: output.path }).catch((e) => (message = String(e)))
                "
              >
                <FolderOpen />Show in {{ windows ? 'Explorer' : 'Finder' }}
              </button>
              <span class="spacer" />
              <small v-if="output.blocked" class="locked" :title="output.blocked"
                ><LockKeyhole />{{ output.blocked }}</small
              >
              <button
                v-else-if="output.bytes"
                class="danger"
                :disabled="active || cleaning || refreshing || cleared === output.path"
                @click="clean(output.path, output.bytes)"
              >
                <Trash2 />Delete Output…
              </button>
              <small v-else>Empty</small>
            </div>
          </article>
        </div>
      </section>
      <small v-if="active && usage.outputs.some((o) => !o.blocked && o.bytes)"
        >Stop this project’s commands before deleting build output.</small
      >
      <small role="status" v-if="message">{{ message }}</small>
    </div>
    <footer>
      <span class="estimate"
        >Estimated total <strong>{{ total(usage) }}</strong></span
      >
      <span class="spacer" />
      <button class="primary" autofocus :disabled="cleaning" @click="emit('close')">
        {{ cleaning ? 'Working…' : 'Done' }}
      </button>
    </footer>
  </dialog>
</template>
<style scoped>
.storage {
  width: min(560px, calc(100vw - 48px));
  padding: 0;
  border: 0;
  color: inherit;
  font-variant-numeric: tabular-nums;
}
.storage::backdrop {
  background: #07090db3;
}
.storage header,
.storage footer {
  height: 58px;
  padding-inline: 20px;
}
.storage h2 {
  font-size: 16px;
  letter-spacing: -0.25px;
}
.project-name {
  font-size: 14px;
  color: #c2c7d0;
}
.slash {
  color: #686e78;
  font-size: 17px;
}
.status {
  display: flex;
  align-items: center;
  gap: 6px;
}
.live::before {
  content: '';
  width: 6px;
  height: 6px;
  background: var(--mint);
  border-radius: 50%;
}
.refresh {
  width: 28px;
  height: 28px;
  margin-right: -5px;
  color: #c2c7d0;
}
.body {
  overflow: auto;
  padding: 18px 20px 20px;
  display: grid;
  gap: 20px;
}
.body small {
  line-height: 1.45;
  overflow-wrap: anywhere;
}
h3 {
  font-size: 12px;
  letter-spacing: 0.1px;
  font-weight: 550;
  margin: 0 0 8px 2px;
  color: #b4bac4;
}
.folders {
  border-radius: 11px;
  border: 1px solid var(--edge);
  background: #ffffff06;
}
article {
  padding: 14px 15px 11px;
}
article + article {
  border-top: 1px solid var(--edge);
}
.folder-title,
.actions,
.locked {
  display: flex;
  align-items: center;
  gap: 8px;
}
.folder-title svg {
  width: 17px;
  height: 17px;
  color: var(--muted);
}
.folder-title .mint {
  color: var(--mint);
}
.folder-title strong {
  font-size: 14px;
  font-weight: 550;
}
.size {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.25px;
  white-space: nowrap;
}
.description {
  margin: 5px 0 0;
  font-size: 13px;
  line-height: 1.45;
  color: #c2c7d0;
}
.path {
  font-size: 12px;
  overflow-wrap: anywhere;
  user-select: text;
  line-height: 1.55;
  color: #adb4bf;
  margin: 6px 0 10px;
}
.actions {
  margin: 0 -6px;
  min-height: 28px;
}
.actions button {
  font-size: 12px;
  height: 28px;
}
.actions svg {
  width: 14px;
  height: 14px;
}
.reveal {
  color: #d0d6df;
}
.locked {
  gap: 6px;
}
.actions small {
  padding-right: 6px;
}
.danger:enabled {
  color: #ff9b91;
}
.danger:hover:enabled {
  background: #ff8e8117;
}
.estimate {
  color: var(--muted);
  display: flex;
  gap: 8px;
  align-items: baseline;
}
.estimate strong {
  font-weight: 550;
  color: #e4e7eb;
}
.storage .primary {
  min-width: 72px;
  height: 31px;
}
@media (max-height: 565px) {
  .body {
    gap: 12px;
    padding-block: 12px;
  }
  article {
    padding-block: 10px 8px;
  }
  .storage header,
  .storage footer {
    height: 52px;
  }
}
</style>

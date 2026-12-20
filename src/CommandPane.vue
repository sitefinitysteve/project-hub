<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue'
import {
  ChevronRight,
  Columns2,
  Eraser,
  Play,
  RotateCw,
  Square,
  SquarePen,
  Terminal,
  X,
} from '@lucide/vue'
import { title, type CommandSpec } from './model'
import { sessions } from './sessions'

const props = defineProps<{
  id: string
  active: boolean
  split: boolean
  choices: CommandSpec[]
  mod: string
}>()
const emit = defineEmits<{
  focus: []
  run: [restart: boolean]
  edit: [command: CommandSpec]
  split: [id: string]
  close: []
}>()
const pane = ref<HTMLElement>()
const host = ref<HTMLElement>()
const session = computed(() => sessions.get(props.id)!)
const command = computed(() => session.value.command)
const project = computed(() => session.value.project)
function focusTerminal() {
  if (!props.active) return
  pane.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  session.value.term?.focus()
}
onMounted(() => {
  session.value.attach(host.value)
  focusTerminal()
})
watch(
  session,
  (next, old) => {
    old.attach()
    next.attach(host.value)
  },
  { flush: 'post' },
)
watch([() => props.active, () => session.value.term], focusTerminal, { flush: 'post' })
onBeforeUnmount(() => session.value?.attach())
function choose(e: Event) {
  const picker = e.target as HTMLSelectElement
  if (picker.value) emit('split', picker.value)
  picker.value = ''
}
</script>
<template>
  <section
    class="command-pane"
    :class="{ focused: active }"
    ref="pane"
    :aria-label="command.name"
    @pointerdown="emit('focus')"
    @focusin="emit('focus')"
  >
    <header class="heading" data-tauri-drag-region>
      <span class="muted ellipsis" :title="project.path">{{ title(project) }}</span><ChevronRight />
      <b class="ellipsis" :title="command.name">{{ command.name }}</b>
      <div class="spacer" data-tauri-drag-region />
      <label
        v-if="choices.length"
        class="split-picker secondary"
        title="Open another command beside this one"
      >
        <Columns2 /><span>Split</span>
        <select aria-label="Split terminal with another command" @change="choose">
          <option value="" disabled selected>Open beside {{ command.name }}</option>
          <option v-for="item in choices" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </label>
      <button
        class="secondary edit"
        :disabled="session.active"
        :title="session.active ? 'Stop the command before editing' : 'Edit command'"
        aria-label="Edit command"
        @click="emit('edit', command)"
      >
        <SquarePen /><span>Edit</span>
      </button>
      <button
        class="secondary restart"
        title="Restart command"
        aria-label="Restart command"
        @click="emit('run', true)"
        :disabled="session.phase === 'Stopping'"
      >
        <RotateCw /><span>Restart</span>
      </button>
      <button
        class="primary run"
        :class="{ stop: session.active }"
        :disabled="session.phase === 'Stopping'"
        @click="emit('run', false)"
      >
        <component :is="session.active ? Square : Play" />{{ session.active ? 'Stop' : 'Run' }}
      </button>
      <button
        v-if="split"
        class="close-pane"
        title="Close pane without stopping the command"
        aria-label="Close pane"
        @click="emit('close')"
      >
        <X />
      </button>
    </header>
    <div class="scriptbar">
      <ChevronRight /><code class="ellipsis" :title="command.script">{{ command.script }}</code>
      <span class="spacer" /><button
        v-if="session.term"
        title="Clear scrollback"
        @click="session.term.clear()"
      >
        <Eraser />
      </button>
    </div>
    <div class="console" ref="host" v-show="session.term" @click="session.term?.focus()"></div>
    <div v-if="!session.term" class="empty">
      <Terminal />
      <h2>Ready to run</h2>
      {{ active ? 'Press ' + mod + 'R' : 'Click Run' }} to start {{ command.name }}
    </div>
    <footer>
      <i class="dot" :class="session.phase" />{{ session.phase }}
      <small class="ellipsis">{{ session.reason }}</small>
      <span class="spacer" /><small class="ellipsis" :title="command.directory || project.path">{{
        command.directory || project.path
      }}</small>
    </footer>
  </section>
</template>

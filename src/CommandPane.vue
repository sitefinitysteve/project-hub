<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue'
import { Terminal } from '@lucide/vue'
import { sessions } from './sessions'

const props = defineProps<{
  id: string
  active: boolean
  mod: string
}>()
const emit = defineEmits<{ focus: [] }>()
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
      <b class="ellipsis" :title="command.name + ' · ' + command.script">{{ command.name }}</b>
      <div class="spacer" data-tauri-drag-region />
    </header>
    <div class="console" ref="host" v-show="session.term" @click="session.term?.focus()"></div>
    <div v-if="!session.term" class="empty">
      <Terminal />
      <h2>Ready to run</h2>
      {{
        active
          ? 'Press ' + mod + 'R to start ' + command.name
          : 'Use Run in the sidebar to start ' + command.name
      }}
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

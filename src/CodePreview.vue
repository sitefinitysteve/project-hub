<script setup lang="ts">
import { onUnmounted, shallowRef, watch } from 'vue'
import type { Token } from './highlight'

const props = defineProps<{ path: string; text?: string; error: string }>()
const tokens = shallowRef<Token[]>()
let worker: Worker | undefined
let current = 0

watch(
  () => [props.path, props.text],
  () => {
    const id = ++current
    tokens.value = undefined
    if (!props.text) return
    if (!worker) {
      worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        if (data.id === current) tokens.value = data.tokens
      }
    }
    worker.postMessage({ id, path: props.path, source: props.text })
  },
  { immediate: true },
)
onUnmounted(() => worker?.terminate())
</script>

<template>
  <div v-if="error" class="empty">{{ error }}</div>
  <div v-else-if="!text" class="empty">
    {{ text === undefined ? 'Reading file…' : 'Empty file' }}
  </div>
  <pre
    v-else
    class="markdown-raw source"
    :key="path"
  ><template v-if="tokens"><span v-for="(token,index) in tokens" :key="index" :style="{color:token.color}">{{ token.content }}</span></template><template v-else>{{ text }}</template></pre>
</template>

<style scoped>
.source {
  white-space: pre;
  tab-size: 4;
  font-size: 12px;
}
</style>

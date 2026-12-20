<script setup lang="ts">
import { computed } from 'vue'
import { FileDiff } from '@lucide/vue'
import LineCounts from './LineCounts.vue'
import type { ChangeSummary } from './gitStats'

const props = defineProps<{ summary?: ChangeSummary; narrow: boolean }>()
const compactAt = computed(() => {
  const limit = props.narrow ? 10_000 : 1_000_000
  return props.summary?.lines?.partial ? limit / 10 : limit
})
</script>

<template>
  <button class="row sub git" :class="{ narrow }">
    <FileDiff /><span class="ellipsis">Changes</span>
    <LineCounts
      v-if="summary?.lines?.added || summary?.lines?.removed"
      :lines="summary.lines"
      :compact-at="compactAt"
    />
    <small v-else-if="summary?.files" class="mint">
      {{ summary.files }} {{ summary.files === 1 ? 'file' : 'files' }}
    </small>
  </button>
</template>

<style scoped>
.ellipsis {
  margin-right: auto;
}
.counts {
  font-size: 12px;
}
.narrow .counts {
  font-size: 11px;
  gap: 4px;
}
</style>

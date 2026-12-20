<script setup lang="ts">
import { computed } from 'vue'
import type { Lines } from './gitStats'

const props = defineProps<{ lines?: Lines | null; compactAt?: number }>()
function format(count: number) {
  return props.compactAt && count >= props.compactAt
    ? count.toLocaleString('en', { notation: 'compact', maximumSignificantDigits: 2 })
    : count.toLocaleString()
}
const description = computed(() => {
  const counts = props.lines
  if (!counts) return 'Binary file'
  return [
    `${counts.added} ${counts.added === 1 ? 'addition' : 'additions'}`,
    `${counts.removed} ${counts.removed === 1 ? 'deletion' : 'deletions'}`,
    counts.partial ? 'Partial total. Some files have no line count.' : '',
  ]
    .filter(Boolean)
    .join(', ')
})
</script>

<template>
  <span v-if="lines !== undefined" class="counts" :title="description" :aria-label="description">
    <template v-if="lines">
      <span class="added">+{{ format(lines.added) }}</span>
      <span class="removed">−{{ format(lines.removed) }}</span>
      <span v-if="lines.partial" class="muted">*</span>
    </template>
    <span v-else>Binary</span>
  </span>
</template>

<style scoped>
.counts {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  letter-spacing: normal;
  text-transform: none;
  color: var(--muted);
}
.added {
  color: #62d69e;
}
.removed {
  color: #ff8795;
}
</style>

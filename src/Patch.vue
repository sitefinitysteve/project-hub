<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { parse, html } from 'diff2html'
import { ColorSchemeType } from 'diff2html/lib/types'
import 'diff2html/bundles/css/diff2html.min.css'
import DOMPurify from 'dompurify'
const props = defineProps<{
  patch: { text: string; truncated: boolean; compact: boolean }
  mode: string
}>()
const files = computed(() => parse(props.patch.text))
const lines = computed(() => files.value.flatMap((f) => f.blocks.flatMap((b) => b.lines)))
const full = computed(() => props.mode === 'Full File' && !props.patch.compact)
const large = computed(() => lines.value.length > 5000)
const rendered = computed(() =>
  DOMPurify.sanitize(
    html(files.value, {
      drawFileList: false,
      matching: 'lines',
      maxLineLengthHighlight: 1000,
      matchingMaxComparisons: 2000,
      colorScheme: ColorSchemeType.DARK,
      wrapLines: true,
      outputFormat: props.mode === 'Split' ? 'side-by-side' : 'line-by-line',
    }),
    { USE_PROFILES: { html: true } },
  ),
)
const scroller = ref<HTMLElement>(),
  map = ref<HTMLCanvasElement>()
const offset = ref(0),
  height = ref(0)
const row = 21
const total = computed(() => row * lines.value.length)
const start = computed(() => Math.max(0, Math.floor(offset.value / row) - 5))
const visible = computed(() =>
  lines.value.slice(start.value, start.value + Math.ceil(height.value / row) + 12),
)
const widest = computed(() =>
  lines.value.reduce((max, line) => Math.max(max, line.content.length), 0),
)
let observer: ResizeObserver | undefined
function paint() {
  const el = map.value
  if (!el || !lines.value.length) return
  const scale = window.devicePixelRatio
  el.width = el.clientWidth * scale
  el.height = el.clientHeight * scale
  const ctx = el.getContext('2d')!
  ctx.scale(scale, scale)
  const dy = el.clientHeight / lines.value.length
  lines.value.forEach(({ content, type }, i) => {
    const color = type === 'insert' ? '#51d596' : type === 'delete' ? '#ff737f' : ''
    const top = i * dy
    if (color) {
      ctx.fillStyle = color + '36'
      ctx.fillRect(0, top, el.clientWidth, Math.max(1, dy))
      ctx.fillStyle = color
      ctx.fillRect(el.clientWidth - 5, top, 5, Math.max(2, dy))
    }
    const code = content.slice(1)
    const indent = code.search(/\S/)
    if (indent < 0) return
    ctx.fillStyle = color || '#777f8d'
    ctx.fillRect(
      5 + Math.min(20, indent),
      top + dy * 0.3,
      Math.min(code.trim().length, el.clientWidth - 14 - Math.min(20, indent)),
      Math.min(2, Math.max(0.7, dy * 0.45)),
    )
  })
}
function jump(e: PointerEvent) {
  if (!scroller.value || !map.value) return
  map.value.setPointerCapture(e.pointerId)
  const { top, height: h } = map.value.getBoundingClientRect()
  scroller.value.scrollTop = ((e.clientY - top) / h) * total.value - height.value / 2
}
function setup() {
  observer?.disconnect()
  if (!scroller.value) return
  const el = scroller.value
  observer = new ResizeObserver(() => {
    height.value = el.clientHeight
    paint()
  })
  observer.observe(el)
  height.value = el.clientHeight
  const first = lines.value.findIndex((l) => l.type !== 'context')
  el.scrollTop = full.value ? Math.max(0, (first - 5) * row) : 0
  offset.value = el.scrollTop
  paint()
}
onMounted(setup)
watch(
  () => props.patch,
  async () => {
    await nextTick()
    setup()
  },
)
onUnmounted(() => observer?.disconnect())
</script>
<template>
  <div class="notice" v-if="patch.compact">
    This file exceeds 512 KiB. Showing changed sections.
  </div>
  <div class="notice" v-if="patch.truncated">Preview limited to 512 KiB.</div>
  <pre v-if="!lines.length || files.some((f) => f.isCombined || f.isBinary)" class="plain">{{
    patch.text || 'No text differences.'
  }}</pre>
  <div v-else-if="full" class="whole">
    <div ref="scroller" class="full-scroll" @scroll="offset = scroller!.scrollTop">
      <div :style="{ height: total + 'px', minWidth: 'calc(120px + ' + widest + 'ch)' }">
        <div :style="{ transform: 'translateY(' + start * row + 'px)' }">
          <div class="line" :class="l.type" v-for="(l, i) in visible" :key="start + i">
            <span>{{ l.oldNumber }}</span><span>{{ l.newNumber }}</span
            ><code>{{ l.content[0] }} {{ l.content.slice(1) }}</code>
          </div>
        </div>
      </div>
    </div>
    <div class="map" title="Click or drag to jump to a line">
      <canvas
        ref="map"
        @pointerdown="jump"
        @pointermove="
          (e) => {
            if (e.buttons === 1) jump(e)
          }
        "
      ></canvas>
      <div
        :style="{
          top: (offset / total) * 100 + '%',
          height: Math.min(100, (height / total) * 100) + '%',
        }"
      ></div>
    </div>
  </div>
  <template v-else-if="large"
    ><div class="notice">Large diff. Choose Full File for a scrollable overview.</div>
    <pre class="plain">{{ patch.text }}</pre>
  </template>
  <div v-else class="patch" v-html="rendered"></div>
</template>
<style>
.patch,
.plain,
.full-scroll {
  overflow: auto;
  flex: 1;
  user-select: text;
  min-width: 0;
}
.plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 14px;
  line-height: 1.6;
  margin: 0;
}
.notice {
  padding: 8px 12px;
  background: #302a20;
  color: #ffd48d;
  font-size: 12px;
}
.patch .d2h-file-header {
  display: none;
}
.patch .d2h-file-wrapper {
  border: 0;
  margin: 0;
}
.patch .d2h-wrapper {
  --d2h-bg-color: #121417;
  --d2h-info-bg-color: #192937;
  --d2h-info-border-color: #273a49;
  --d2h-dim-color: #939ba8;
  --d2h-change-del-color: #48232b;
  --d2h-change-ins-color: #193629;
}
.patch .d2h-diff-table {
  font: 12px/21px var(--mono);
  tab-size: 4;
}
.patch .d2h-info {
  color: #9bbde3;
  padding-block: 4px;
}
.patch .d2h-code-linenumber,
.patch .d2h-code-side-linenumber {
  font-size: 11px;
  color: #919aaa;
  user-select: none;
}
.patch .d2h-ins,
.line.insert {
  background-color: #143427;
}
.patch .d2h-del,
.line.delete {
  background-color: #412229;
}
.patch .d2h-ins ins {
  background: #225e3d;
}
.patch .d2h-del del {
  background: #7a303c;
}
.whole {
  display: flex;
  min-height: 0;
  flex: 1;
}
.full-scroll {
  font: 12px/21px var(--mono);
  tab-size: 4;
}
.line {
  display: flex;
  height: 21px;
  white-space: pre;
}
.line span {
  width: 50px;
  text-align: right;
  padding-right: 10px;
  color: #929ca9;
  background: #ffffff06;
  user-select: none;
}
.line code {
  padding-left: 10px;
}
.map {
  position: relative;
  width: 66px;
  flex: none;
  border-left: 1px solid var(--edge);
  background: #181b20;
  overflow: hidden;
}
.map canvas {
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: none;
}
.map div {
  position: absolute;
  left: 0;
  right: 0;
  background: #afbfda1f;
  border: 1px solid #c6def333;
  pointer-events: none;
  min-height: 4px;
}
</style>

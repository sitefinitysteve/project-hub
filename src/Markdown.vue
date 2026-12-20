<script setup lang="ts">
import { ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import GithubSlugger from 'github-slugger'
import type { Change } from './model'

const props = defineProps<{ root: string; file: Change; source: string }>()
const article = ref<HTMLElement>()
function jump(event: MouseEvent) {
  const link = (event.target as Element).closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href')
  if (href?.startsWith('#')) {
    let id = 'md-' + href.slice(1)
    try {
      id = decodeURIComponent(id)
    } catch {
      return
    }
    document.getElementById(id)?.scrollIntoView()
  }
}
watch(
  [article, () => props.source],
  () => {
    const host = article.value
    if (!host) return
    const { root, file, source } = props
    const fragment = DOMPurify.sanitize(marked.parse(source, { async: false, gfm: true }), {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: [
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'b',
        'strong',
        'em',
        'i',
        'a',
        'p',
        'br',
        'hr',
        'blockquote',
        'del',
        's',
        'ul',
        'ol',
        'li',
        'pre',
        'code',
        'kbd',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
        'details',
        'summary',
        'sup',
        'sub',
        'img',
        'input',
        'div',
        'span',
      ],
      ALLOWED_ATTR: [
        'align',
        'title',
        'href',
        'src',
        'alt',
        'width',
        'height',
        'checked',
        'start',
        'open',
      ],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    })
    if (!fragment) {
      host.textContent = 'No preview available.'
      return
    }
    const slugger = new GithubSlugger()
    for (const h of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6'))
      h.id = 'md-' + slugger.slug(h.textContent ?? '')
    for (const el of fragment.querySelectorAll('[src]:not(img)')) el.removeAttribute('src')
    for (const box of fragment.querySelectorAll('input')) {
      box.type = 'checkbox'
      box.disabled = true
    }
    for (const a of fragment.querySelectorAll('a')) {
      const href = a.getAttribute('href')
      if (href && !href.startsWith('#')) {
        a.title = href
        a.removeAttribute('href')
      }
    }
    // Resolve images against the same Git version as the document. Never request remote assets.
    let count = 0
    for (const img of fragment.querySelectorAll('img')) {
      const src = img.getAttribute('src')
      img.removeAttribute('src')
      if (!src || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src.trim()) || count >= 16) {
        img.replaceWith(img.alt)
        continue
      }
      try {
        const base = file.path.split('/').map(encodeURIComponent).join('/')
        const image = decodeURIComponent(
          new URL(src, 'https://repo.invalid/' + base).pathname.slice(1),
        )
        count++
        void invoke<string>('markdown', { root, file, image }).then(
          (url) => {
            img.src = url
          },
          () => img.replaceWith(img.alt),
        )
      } catch {
        img.replaceWith(img.alt)
      }
    }
    host.replaceChildren(fragment)
  },
  { flush: 'post' },
)
</script>
<template>
  <div class="markdown-scroll">
    <article ref="article" class="markdown-body" @click="jump" />
  </div>
</template>
<style>
.markdown-scroll {
  overflow: auto;
  flex: 1;
  margin: 0;
  user-select: text;
  overflow-wrap: anywhere;
}
.markdown-body {
  max-width: 900px;
  margin: 0 auto;
  padding: 25px clamp(20px, 3vw, 42px) 48px;
  font-size: 14px;
  line-height: 1.6;
}
.markdown-body :is(h1, h2, h3, h4, h5, h6) {
  line-height: 1.3;
  margin: 1.3em 0 0.6em;
  scroll-margin-top: 20px;
  font-weight: 600;
}
.markdown-body :is(h1, h2) {
  padding-bottom: 0.35em;
  border-bottom: 1px solid var(--edge);
}
.markdown-body h1 {
  font-size: 1.9em;
}
.markdown-body h2 {
  font-size: 1.45em;
}
.markdown-body h3 {
  font-size: 1.2em;
}
.markdown-body :is(p, pre, ul, ol, blockquote, table, details, hr) {
  margin: 0 0 1em;
}
.markdown-body > :first-child {
  margin-top: 0;
}
.markdown-body blockquote {
  border-left: 3px solid var(--mint);
  padding: 0 1em;
  color: #b4bfc9;
}
.markdown-body :is(ol, ul) {
  padding-left: 1.6em;
}
.markdown-body li + li {
  margin-top: 0.25em;
}
.markdown-body li:has(> input) {
  list-style: none;
}
.markdown-body input {
  margin: 0 0.4em 0 -1.4em;
  accent-color: var(--mint);
}
.markdown-body a {
  color: #7dbdff;
}
.markdown-body a[href],
.markdown-body summary {
  cursor: pointer;
}
.markdown-body a[href]:hover {
  text-decoration: underline;
}
.markdown-body img {
  max-width: 100%;
  height: auto;
}
.markdown-body :is(code, kbd) {
  font: 0.9em var(--mono);
  background: #ffffff12;
  border-radius: 4px;
  padding: 0.15em 0.35em;
}
.markdown-body pre {
  padding: 15px 17px;
  border-radius: 7px;
  background: #1b1f25;
  overflow: auto;
}
.markdown-body pre code {
  padding: 0;
  background: none;
  line-height: 1.6;
}
.markdown-body table {
  border-collapse: collapse;
  display: block;
  max-width: 100%;
  overflow: auto;
}
.markdown-body :is(td, th) {
  padding: 6px 13px;
  border: 1px solid #363c44;
}
.markdown-body :is(th, tr:nth-child(even)) {
  background: #ffffff06;
}
</style>

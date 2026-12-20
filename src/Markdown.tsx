import './Markdown.css'
import { invoke } from '@tauri-apps/api/core'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import GithubSlugger from 'github-slugger'
import type { Change } from './model'

import { useEffect, useRef } from 'react'
function jump(event: React.MouseEvent) {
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

export default function Markdown({
  root,
  file,
  source,
}: {
  root: string
  file: Change
  source: string
}) {
  const article = useRef<HTMLElement>(null)
  useEffect(() => {
    const host = article.current
    if (!host) return
    let cancelled = false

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
            if (!cancelled) img.src = url
          },
          () => {
            if (!cancelled) img.replaceWith(img.alt)
          },
        )
      } catch {
        img.replaceWith(img.alt)
      }
    }
    host.replaceChildren(fragment)
    return () => {
      cancelled = true
    }
  }, [root, source, file.path, file.original, file.status, file.staged])

  return (
    <div className="markdown-scroll">
      <article ref={article} onClick={jump} className="markdown-body" />
    </div>
  )
}

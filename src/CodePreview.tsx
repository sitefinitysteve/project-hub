import { useEffect, useState } from 'react'
import type { Token } from './highlight'
import './CodePreview.css'

let sharedWorker: Worker | null = null
let nextRequestId = 0
let activeConsumers = 0
let idleTimer: number | undefined
const pending = new Map<number, (tokens?: Token[]) => void>()

function getWorker() {
  clearTimeout(idleTimer)
  idleTimer = undefined
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' })
    sharedWorker.onmessage = ({ data }: MessageEvent<{ id: number; tokens?: Token[] }>) => {
      const resolve = pending.get(data.id)
      if (!resolve) return
      pending.delete(data.id)
      resolve(data.tokens)
    }
  }
  return sharedWorker
}

function releaseWorker() {
  if (--activeConsumers > 0 || !sharedWorker) return
  clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => {
    if (activeConsumers === 0 && pending.size === 0 && sharedWorker) {
      sharedWorker.terminate()
      sharedWorker = null
    }
  }, 60_000)
}

export default function CodePreview({
  path,
  text,
  error,
}: {
  path: string
  text?: string
  error: string
}) {
  const [highlight, setHighlight] = useState<{ path: string; text: string; tokens?: Token[] }>()
  useEffect(() => {
    activeConsumers++
    return releaseWorker
  }, [])
  useEffect(() => {
    if (!text) return
    const id = ++nextRequestId
    pending.set(id, (tokens) => setHighlight({ path, text, tokens }))
    getWorker().postMessage({ id, path, source: text })
    return () => {
      pending.delete(id)
    }
  }, [path, text])
  if (error) return <div className="empty">{error}</div>
  if (!text)
    return <div className="empty">{text === undefined ? 'Reading file…' : 'Empty file'}</div>
  const tokens = highlight?.path === path && highlight.text === text ? highlight.tokens : undefined
  return (
    <pre className="markdown-raw source" key={path}>
      {tokens
        ? tokens.map((token, index) =>
            token.color ? (
              <span key={index} style={{ color: token.color }}>
                {token.content}
              </span>
            ) : (
              token.content
            ),
          )
        : text}
    </pre>
  )
}

import clsx from 'clsx'
import { lazy, Suspense, useState } from 'react'
import { Pencil } from 'lucide-react'
import CodePreview from './CodePreview'
import type { Project } from './model'
const Markdown = lazy(() => import('./Markdown'))
const markdownViews = ['Preview', 'Raw'] as const

export default function ExplorerPreview({
  project,
  selected,
  text,
  readError,
  onEdit,
}: {
  project: Project
  selected: string
  text?: string
  readError: string
  onEdit?: () => void
}) {
  const [markdownView, setMarkdownView] = useState<(typeof markdownViews)[number]>('Preview')
  const markdown = /\.(md|markdown|mdown|mkd)$/i.test(selected)
  const rendered = markdown && markdownView === 'Preview' && !readError && !!text
  return (
    <>
      <div className="file-heading">
        <span title={selected} className="ellipsis">
          {selected}
        </span>
        <span className="spacer" />
        {markdown ? (
          <div aria-label="Markdown view" className="segments">
            {markdownViews.map((item) => (
              <button
                key={item}
                aria-pressed={markdownView === item}
                onClick={() => setMarkdownView(item)}
                className={clsx({ selected: markdownView === item })}
              >
                {item}
              </button>
            ))}
          </div>
        ) : null}
        {onEdit && text !== undefined && !readError ? (
          <button onClick={onEdit} className="secondary">
            <Pencil />
            Edit
          </button>
        ) : null}
      </div>
      {rendered ? (
        <Suspense fallback={<div className="empty">Loading preview…</div>}>
          <Markdown
            key={selected}
            root={project.path}
            file={{ path: selected, status: '', staged: false, key: selected }}
            source={text!}
          />
        </Suspense>
      ) : (
        <CodePreview path={selected} text={text} error={readError} />
      )}
    </>
  )
}

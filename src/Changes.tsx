import { ReviewNotes, ReviewToggle, ReviewTools } from './ReviewTools'
import { reviewFiles } from './reviewBook'
import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { createElement } from 'react'
import './Changes.css'
import {
  GitBranch,
  RefreshCw,
  ChevronRight,
  Columns2,
  Rows3,
  PanelRight,
  Layers,
  Search,
  ArrowDownWideNarrow,
} from 'lucide-react'
import ChangedFiles, { type FileView } from './ChangedFiles'
import ExplorerTree from './ExplorerTree'
import ExplorerPreview from './ExplorerPreview'
import { useExplorer } from './useExplorer'
import { title, type Project } from './model'
import { diffModes } from './configuration'
import { useFilesWidth } from './useFilesWidth'
import LineCounts from './LineCounts'
import { changeSummary, type ChangeSummary } from './gitStats'

import { useState, useEffect, useImperativeHandle, useMemo, Suspense, lazy } from 'react'
import { ArrowUpFromLine, X } from 'lucide-react'
import type { ProjectView } from './workspace'
import { createReview, documentViews } from './review'
import CommitForm from './CommitForm'
const Markdown = lazy(() => import('./Markdown'))
const AllPatches = lazy(() => import('./AllPatches'))
const Patch = lazy(() => import('./Patch'))

export default observer(function Changes({
  project,
  onSummary,
  ref,
}: {
  project: Project
  onSummary: (path: string, summary?: ChangeSummary) => void
  ref?: React.Ref<ProjectView>
}) {
  const [review] = useState(() => createReview(project, onSummary))
  useEffect(review.start, [review])
  const [fileView, setFileView] = useState<FileView>(() => {
    const saved = localStorage.getItem('changesFileView')
    return saved === 'tree' || saved === 'folders' ? saved : 'list'
  })
  const [navigation, setNavigation] = useState<HTMLSpanElement | null>(null)
  const [filter, setFilter] = useState('')
  const [largest, setLargest] = useState(false)
  const tree = fileView === 'tree'
  const explorer = useExplorer(project, tree)
  const { prefix, selected: previewPath } = explorer.state
  const previewing = tree && !!previewPath
  function changeView(next: FileView) {
    if (next !== 'tree') void explorer.preview('')
    setFileView(next)
    localStorage.setItem('changesFileView', next)
  }
  function refresh() {
    void review.refresh()
    if (tree) void explorer.refresh()
  }
  useImperativeHandle(ref, () => ({ refresh }))
  const { state } = review
  const {
    root,
    branch,
    files,
    stats,
    mode: savedMode,
    view,
    problem,
    ready,
    reviewingAll,
    source,
    readError,
    patch,
    ahead,
    target,
    targetError,
    unborn,
  } = state
  const { notice, failure, pending } = review.actions
  const busy = !!pending
  const selected = previewing || reviewingAll ? undefined : review.current.get()
  const book = review.book.get()
  const reviewed = new Set(book.reviewed.keys())
  const query = tree ? '' : filter.trim()
  const visible = useMemo(
    () => reviewFiles(files, query, fileView === 'list' && largest, stats),
    [files, query, fileView, largest, stats],
  )
  const current = query && selected && !visible.includes(selected) ? undefined : selected
  const mark =
    current && patch && !patch.truncated && !readError
      ? () => book.toggle(current, patch.text, stats)
      : undefined
  const selectedPath = current?.path.startsWith(prefix) ? current.path.slice(prefix.length) : ''
  const other =
    tree && current
      ? files.find((f) => f.path === current.path && f.staged !== current.staged)
      : undefined
  function selectPath(path: string) {
    const change =
      files.find((f) => f.path === prefix + path && !f.staged) ??
      files.find((f) => f.path === prefix + path)
    if (change) {
      void explorer.preview('')
      review.choose(change)
    } else {
      if (reviewingAll) review.toggleReviewAll()
      void explorer.preview(path)
    }
  }
  const markdown = review.markdown.get()
  const mode = reviewingAll && savedMode === 'Full File' ? 'Unified' : savedMode
  const image = current && patch?.images && 'Ok' in patch.images && !patch.text.includes('\n@@ ')
  const reading = !!current && review.reading.get()
  const summary = useMemo(() => changeSummary(files, stats), [files, stats])
  const { stagedCount, untrackedCount, hasConflicts } = useMemo(() => {
    let stagedCount = 0
    let untrackedCount = 0
    let hasConflicts = false
    for (const f of files) {
      if (f.staged) stagedCount++
      if (f.status === 'U') untrackedCount++
      if (f.status === '!') hasConflicts = true
    }
    return { stagedCount, untrackedCount, hasConflicts }
  }, [files])
  const { filesWidth, resizeFiles, resetFilesWidth } = useFilesWidth('changesFilesWidth')

  return (
    <>
      <header data-tauri-drag-region="" className="heading changes-heading">
        <span title={project.path} className="project-name muted ellipsis">
          {title(project)}
        </span>
        <ChevronRight className="trail" />
        <b>Changes</b>
        <span data-tauri-drag-region="" className="spacer" />
        {branch ? (
          <span title={branch} className="branch muted ellipsis">
            <GitBranch /> {branch}
          </span>
        ) : null}
        {ready && !problem && (
          <button
            className="secondary push"
            aria-label={
              ahead > 0
                ? 'Push ' + ahead + (ahead === 1 ? ' commit' : ' commits') + ' to ' + branch
                : undefined
            }
            title={
              target ? 'Push existing commits to ' + target.remote + '/' + branch : targetError
            }
            disabled={busy || !target || unborn}
            onClick={() => void review.submit('push')}
          >
            <ArrowUpFromLine />
            {pending === 'push' ? 'Pushing…' : target?.publish ? 'Publish Branch' : 'Push'}
            {ahead > 0 && <span>{ahead}</span>}
          </button>
        )}
        {ready && !problem ? (
          <div
            title="Distinct files and combined staged and working tree changes"
            className="summary"
          >
            <span>
              {summary.files} {summary.files === 1 ? 'file' : 'files'}
            </span>
            <LineCounts lines={summary.lines} />
          </div>
        ) : null}
        {!previewing &&
          !reading &&
          (reviewingAll || (files.length > 1 && (mode !== 'Full File' || image))) && (
            <button
              title="Review all changes"
              aria-label="Review all changes"
              aria-pressed={reviewingAll}
              onClick={review.toggleReviewAll}
            >
              <Layers />
            </button>
          )}
        {!previewing && !reading && !image ? (
          <div className="segments">
            {diffModes.map((m, i) => (
              <button
                key={m}
                onClick={() => review.switchMode(m)}
                title={m}
                aria-label={m}
                aria-pressed={mode === m}
                className={clsx({ selected: mode === m })}
              >
                {createElement([Rows3, Columns2, PanelRight][i], {})}
                <span className="mode-name">{m}</span>
              </button>
            ))}
          </div>
        ) : null}
        <button title="Refresh changes" disabled={busy} onClick={refresh}>
          <RefreshCw />
        </button>
      </header>
      {(notice || failure) && (
        <div role={failure ? 'alert' : 'status'} className={clsx('git-feedback', { failure })}>
          <span>{failure || notice}</span>
          <button aria-label="Dismiss Git message" onClick={review.dismiss}>
            <X />
          </button>
        </div>
      )}
      <ReviewNotes book={book} />
      {ready && !problem && !previewing && !reading && files.length > 0 && (
        <ReviewTools
          files={visible}
          current={current}
          stats={stats}
          book={book}
          choose={review.choose}
          mark={mark}
        />
      )}
      {problem ? (
        <div className="empty">{problem}</div>
      ) : !ready ? (
        <div className="empty">Reading Git status…</div>
      ) : (
        <div className="review">
          <div className="files change-column" style={{ width: filesWidth }}>
            <ChangedFiles
              view={fileView}
              onViewChange={changeView}
              collapseAll={explorer.collapseAll}
              projectTree={
                fileView === 'tree' ? (
                  <ExplorerTree
                    embedded
                    project={project}
                    explorer={explorer}
                    selected={previewPath || selectedPath}
                    onSelect={selectPath}
                  />
                ) : null
              }
              files={visible}
              reviewed={reviewed}
              filtered={!!query}
              selected={current?.key}
              stats={stats}
              busy={busy}
              onChoose={review.choose}
              onToggle={review.toggle}
              onStageAll={review.stageAll}
            >
              <CommitForm
                draft={review.draft()}
                branch={branch}
                staged={stagedCount}
                changes={summary.files}
                status={state.status}
                untracked={untrackedCount}
                conflicts={hasConflicts}
                pending={pending}
                target={target}
                targetError={targetError}
                onCommit={review.submit}
              />
              {!tree && (files.length > 1 || filter) && (
                <div className="change-filter">
                  <label>
                    <Search />
                    <input
                      type="text"
                      aria-label="Filter changed files"
                      placeholder="Filter files…"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setFilter('')
                          e.currentTarget.blur()
                        }
                        if (e.key === 'Enter' && visible[0]) {
                          review.choose(visible[0])
                          e.currentTarget.blur()
                        }
                      }}
                    />
                  </label>
                  {filter && (
                    <button
                      title="Clear file filter"
                      aria-label="Clear file filter"
                      onClick={() => setFilter('')}
                    >
                      <X />
                    </button>
                  )}
                  {fileView === 'list' && (
                    <button
                      aria-pressed={largest}
                      title="Largest changes first"
                      aria-label="Largest changes first"
                      onClick={() => setLargest(!largest)}
                    >
                      <ArrowDownWideNarrow />
                    </button>
                  )}
                </div>
              )}
            </ChangedFiles>
          </div>
          <div
            title="Drag to resize · Double-click to reset"
            onPointerDown={resizeFiles}
            onDoubleClick={resetFilesWidth}
            className="divider"
          />
          {previewing ? (
            <div className="review-body">
              <ExplorerPreview
                project={project}
                selected={previewPath}
                text={explorer.state.text}
                readError={explorer.state.readError}
              />
            </div>
          ) : reviewingAll ? (
            <div className="review-body">
              {!visible.length && <div className="empty">No diffs match the file filter.</div>}
              <Suspense fallback={<div className="empty">Loading diffs…</div>}>
                <AllPatches
                  root={root}
                  mode={mode}
                  files={visible}
                  stats={stats}
                  book={book}
                  busy={busy}
                  onHunk={review.toggleHunk}
                  onChoose={review.choose}
                  onToggle={review.toggle}
                />
              </Suspense>
            </div>
          ) : current ? (
            <div className="review-body">
              <div className="file-heading">
                <span title={current.path} className="ellipsis">
                  {current.path}
                </span>
                <span className="spacer" />
                {other && (
                  <div aria-label="Git version" className="segments">
                    {[true, false].map((staged) => (
                      <button
                        key={String(staged)}
                        aria-pressed={current.staged === staged}
                        className={clsx({ selected: current.staged === staged })}
                        onClick={() => review.choose(current.staged === staged ? current : other)}
                      >
                        {staged ? 'Staged' : 'Working tree'}
                      </button>
                    ))}
                  </div>
                )}
                {markdown ? (
                  <div aria-label="Markdown view" className="segments">
                    {documentViews.map((item) => (
                      <button
                        key={item}
                        aria-pressed={view === item}
                        onClick={() => review.switchView(item)}
                        className={clsx({ selected: view === item })}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                ) : null}
                {!reading && (
                  <ReviewToggle
                    book={book}
                    file={current}
                    disabled={!mark}
                    toggle={() => mark?.()}
                  />
                )}
                <button
                  disabled={busy || current.status === '!'}
                  onClick={() => review.toggle(current)}
                  className="secondary"
                >
                  {current.staged ? 'Unstage' : 'Stage'}
                </button>
              </div>
              {reading ? (
                <>
                  {current.status === 'D' ? (
                    <div className="notice">Showing the version before deletion.</div>
                  ) : null}
                  {readError ? (
                    <div className="empty">{readError}</div>
                  ) : source === undefined ? (
                    <div className="empty">Reading Markdown…</div>
                  ) : !source ? (
                    <div className="empty">Empty file</div>
                  ) : view === 'Raw' ? (
                    <pre key={current.key} className="markdown-raw">
                      {source}
                    </pre>
                  ) : (
                    <Suspense fallback={<div className="empty">Loading preview…</div>}>
                      <Markdown key={current.key} source={source} root={root} file={current} />
                    </Suspense>
                  )}
                </>
              ) : readError ? (
                <div className="empty">{readError}</div>
              ) : patch ? (
                <Suspense fallback={<div className="empty">Loading diff…</div>}>
                  <Patch
                    key={current.key + (patch.images ? '' : mode)}
                    patch={patch}
                    navigation={navigation}
                    book={book}
                    mode={mode}
                    file={current}
                    busy={busy}
                    onHunk={review.toggleHunk}
                  />
                </Suspense>
              ) : null}
            </div>
          ) : (
            <div className="empty">
              {!files.length
                ? 'Working tree clean'
                : visible.length
                  ? 'Select a matching file or press Enter in the filter.'
                  : 'No diffs match the file filter.'}
            </div>
          )}
        </div>
      )}
      <footer>
        <span className="ellipsis">
          {query
            ? 'Filter applies to review only. Commits include all staged changes.'
            : root || project.path}
        </span>
        <span className="spacer" />
        {!files.length && book.notes.size > 0 && (
          <button onClick={() => (book.dialog.value = 'summary')}>
            Review notes ({book.notes.size})
          </button>
        )}
        <span ref={setNavigation} className="edit-navigation" />
        {current ? (current.staged ? 'Staged' : 'Working tree') : ''}
      </footer>
    </>
  )
})

import { ChevronRight, FileText, Settings2, Terminal } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef } from 'react'
import { title, type Project } from './model'
import type { TestMonitor, TestRun } from './testMonitor'
import { TestOutput } from './TestOutput'
import { Elapsed, ResultIcon, resultLabel } from './TestRow'

function Log({ run }: { run: TestRun }) {
  const ref = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [run.output])
  return (
    <>
      <div className={'test-summary inline test-' + run.phase} role="status">
        <ResultIcon phase={run.phase} />
        <strong>{resultLabel(run)}</strong>
        {run.phase === 'failed' && !!run.passed && (
          <span className="passed-count">{run.passed.toLocaleString()} passed</span>
        )}
        {run.blocked && <span className="blocked">Commit blocked</span>}
        <span className="spacer" />
        {run.suite && <small>{run.suite}</small>}
        {run.phase === 'running' ? (
          <Elapsed since={run.run} />
        ) : (
          run.duration && <small>{run.duration}</small>
        )}
      </div>
      {run.output ? (
        <pre
          aria-label="Test output"
          tabIndex={0}
          ref={ref}
          className="test-log"
          onScroll={(event) => {
            const el = event.currentTarget
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20
          }}
        >
          <TestOutput text={run.output} />
        </pre>
      ) : (
        <div className="empty test-empty">Waiting for test output…</div>
      )}
    </>
  )
}

export default observer(function TestResults({
  project,
  tests,
}: {
  project: Project
  tests: TestMonitor
}) {
  const run = tests.runs.get(project.id)
  const source = run?.command || run?.path
  return (
    <section className="test-results" aria-label="Test results">
      <header data-tauri-drag-region="" className="heading">
        <span title={project.path} className="muted ellipsis">
          {title(project)}
        </span>
        <ChevronRight />
        <b>Test results</b>
        <span data-tauri-drag-region="" className="spacer" />
        <button
          title="Test monitor settings"
          aria-haspopup="dialog"
          onClick={() => tests.openSettings(project)}
        >
          <Settings2 />
        </button>
      </header>
      {run ? <Log key={run.run} run={run} /> : <div className="empty">Waiting for a test run…</div>}
      {run && (
        <footer>
          {run.command ? <Terminal /> : <FileText />}
          <span title={source} className="ellipsis mono">
            {source}
          </span>
          <span className="spacer" />
          {!!run.modified && (
            <time dateTime={new Date(run.modified).toISOString()}>
              {new Date(run.modified).toLocaleString()}
            </time>
          )}
        </footer>
      )}
    </section>
  )
})

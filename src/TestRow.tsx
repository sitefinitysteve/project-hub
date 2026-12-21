import { CircleCheck, CircleX, CircleAlert, FlaskConical, LoaderCircle, X } from 'lucide-react'
import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import type { Project } from './model'
import type { TestMonitor, TestRun } from './testMonitor'
import './TestMonitor.css'

const labels = {
  waiting: 'Waiting',
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  error: 'Log error',
  incomplete: 'Incomplete',
}

export function resultLabel(run: TestRun) {
  if (run.phase === 'failed' && run.failed) return run.failed.toLocaleString() + ' failed'
  if (run.phase === 'passed' && run.passed) return run.passed.toLocaleString() + ' passed'
  return labels[run.phase]
}

export function ResultIcon({ phase }: Pick<TestRun, 'phase'>) {
  const Icon = {
    waiting: FlaskConical,
    running: LoaderCircle,
    passed: CircleCheck,
    failed: CircleX,
    error: CircleAlert,
    incomplete: CircleAlert,
  }[phase]
  return <Icon aria-hidden className={'test-icon test-' + phase} />
}

export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - since) / 1000))
  return (
    <span className="elapsed">
      {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
    </span>
  )
}

type Props = { project: Project; tests: TestMonitor }

export const TestIndicator = observer(function TestIndicator({ project, tests }: Props) {
  const run = tests.runs.get(project.id)
  if (!run || !tests.visible(project) || !['running', 'failed', 'error'].includes(run.phase))
    return null
  return (
    <span
      className="test-indicator"
      role="img"
      aria-label={'Tests · ' + resultLabel(run)}
      title={resultLabel(run)}
    >
      <ResultIcon phase={run.phase} />
    </span>
  )
})

export const TestRow = observer(function TestRow({
  project,
  tests,
  chosen,
  onSelect,
  onLeave,
}: Props & {
  chosen: boolean
  onSelect: () => void
  onLeave: () => void
}) {
  const run = tests.runs.get(project.id)
  if (!chosen && !tests.visible(project)) return null
  const phase = run?.phase ?? 'waiting'
  const label = run ? resultLabel(run) : labels.waiting
  const subtitle = [run?.suite, label, run?.blocked && 'Commit blocked'].filter(Boolean).join(' · ')
  return (
    <div className={clsx('row sub test-row test-' + phase, { chosen })}>
      <button aria-current={chosen ? 'page' : undefined} onClick={onSelect} title={subtitle}>
        <ResultIcon phase={phase} />
        Tests
        <span className="test-result">{label}</span>
        <span className="spacer" />
        {run?.phase === 'running' && <Elapsed since={run.run} />}
        {run?.phase === 'failed' && !!run.passed && (
          <span className="passed-count">{run.passed.toLocaleString()} passed</span>
        )}
      </button>
      <button
        className="dismiss-test"
        title={run ? 'Hide this test run' : 'Close test results'}
        onClick={() => {
          if (run) tests.setVisible(project.id, false)
          if (chosen) onLeave()
        }}
      >
        <X />
      </button>
    </div>
  )
})

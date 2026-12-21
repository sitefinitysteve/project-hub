// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { TestOutput } from './TestOutput'

it('colors mixed summaries, diffs, locations and timing without modifying copied output', () => {
  const text = [
    ' DEV  v5.1.2',
    '   Tests: 1 failed, 12,345 passed, 2 skipped',
    ' Duration 381ms (transform 66%, import 24%)',
    ' FAIL  probe.test.mjs > simple',
    'AssertionError: expected 4 to be 3',
    '- Expected',
    '+ Received',
    ' ❯ probe.test.mjs:2:31',
    ' PASS  Waiting for file changes...',
    '<img src=x> 0 failed',
  ].join('\n')
  const { container } = render(<TestOutput text={text} />)
  expect(container.textContent).toBe(text)
  expect(container.querySelector('img')).toBeNull()
  const tokens = (kind: string) =>
    Array.from(container.querySelectorAll('.log-' + kind), (e) => e.textContent.trim())
  expect(tokens('success')).toEqual(['12,345 passed', 'PASS'])
  expect(tokens('failure')).toEqual(['1 failed', 'FAIL', 'AssertionError'])
  expect(tokens('warning')).toEqual(['2 skipped'])
  expect(tokens('location')).toEqual(['probe.test.mjs:2:31'])
  expect(tokens('time')).toEqual(['381ms'])
  expect(tokens('removed')).toEqual(['- Expected'])
  expect(tokens('added')).toEqual(['+ Received'])
})

it('highlights Pest assertion diffs and pytest summaries inside separators', () => {
  const text = [
    '   FAILED  Tests\\Feature\\Example',
    '   Failed asserting that two arrays are identical.',
    '   -Array &0 []',
    '   +Array &0 [',
    '   +    0 => "wrong value",',
    '   +]',
    '   at tests/Example.php:103',
    '   Tests: 1 failed, 5744 passed (52178 assertions)',
    '   ❌ UNIT/FEATURE TESTS FAILED - COMMIT BLOCKED',
    '=== 2 failed, 8 passed in 1.30s ===',
    '127.0.0.1:8000 0 passed',
  ].join('\n')
  const { container } = render(<TestOutput text={text} />)
  expect(container.textContent).toBe(text)
  expect(container.querySelectorAll('.log-added')).toHaveLength(3)
  expect(container.querySelectorAll('.log-removed')).toHaveLength(1)
  expect(container.querySelectorAll('.log-success')).toHaveLength(2)
  expect(container.querySelectorAll('.log-location')).toHaveLength(1)
  expect(container.querySelector('.log-location')?.textContent).toBe('tests/Example.php:103')
  expect(container.querySelectorAll('.log-failure')).toHaveLength(6)
})

it('limits markup for very busy output without losing text or the final summary', () => {
  const text = '1 failed 2 passed '.repeat(2500) + '\nTests: 32 skipped'
  const { container } = render(<TestOutput text={text} />)
  expect(container.childElementCount).toBeLessThanOrEqual(2000)
  expect(container.querySelector('.log-warning')?.textContent).toBe('32 skipped')
  expect(container.textContent).toBe(text)
})

import { memo, type ReactNode } from 'react'

// Logs and terminals share the same plain text. Style recognized tokens without
// injecting HTML, changing whitespace or losing the original text when copied.
const rules = {
  removed: /^[ \t]*-(?:[ \t]+|Array\b|\]).*$/,
  added: /^[ \t]*\+(?:[ \t]+|Array\b|\]).*$/,
  dim: /^[ \t]*(?:press [^\n]*to quit|[.·]{5,}|\d+\|)|[⎯─=]{3,}|\b(?:Test Files|Tests|Start at|Duration|Time|Parallel)\b|\((?:transform|import|setup|collect) [^\n]*\)/,
  success: /\b(?:PASS|PASSED|OK|[1-9][\d,]* (?:pass|passed)|pass [1-9]\d*)\b|[✓✔]+/,
  failure:
    /\b(?:FAIL|FAILED|ERROR|COMMIT BLOCKED|Failed asserting|\w*Error|[1-9][\d,]* (?:fail|failed)|fail [1-9]\d*|(?:Errors|Failures): [1-9]\d*)\b|[×✗✘]+/,
  warning: /\b(?:WARN|SKIP|TODO|\d[\d,]* (?:skipped|pending|incomplete|todo))\b/,
  stage: /\b(?:DEV|RUN|RERUN|Running|Waiting for file changes|Watching for file changes)\b/,
  location: /(?:^|[ \t(])[\w./\\:-]+\.[a-zA-Z]\w{0,9}:\d+(?::\d+)?\b/,
  time: /\b(?:\d+(?:\.\d+)?(?:ms|s)|\d\d:\d\d:\d\d)\b/,
}

const pattern = new RegExp(
  Object.entries(rules)
    .map(([name, rule]) => '(?<' + name + '>' + rule.source + ')')
    .join('|'),
  'gm',
)

export const TestOutput = memo(function TestOutput({ text }: { text: string }) {
  const parts: ReactNode[] = []
  let cursor = 0
  const tokens = new RegExp(pattern)
  for (let match; (match = tokens.exec(text));) {
    const groups = match.groups!
    const kind = Object.keys(groups).find((name) => groups[name] !== undefined)
    const prefix = kind === 'location' && /^[ \t(]/.test(match[0]) ? 1 : 0
    if (cursor < match.index + prefix) parts.push(text.slice(cursor, match.index + prefix))
    parts.push(
      <span key={match.index} className={'log-' + kind}>
        {match[0].slice(prefix)}
      </span>,
    )
    cursor = match.index + match[0].length
    // Leave room for the final summary even on very busy runs.
    if (parts.length >= 1800 && cursor < text.length - 2048) tokens.lastIndex = text.length - 2048
    if (parts.length >= 2400) break
  }
  parts.push(text.slice(cursor))
  return <>{parts}</>
})

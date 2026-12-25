import clsx from 'clsx'
import { observer } from 'mobx-react-lite'
import { Eraser, Terminal, X } from 'lucide-react'
import { sessions } from './sessions'
import { observeWebgl } from './webgl'

import { useRef, useLayoutEffect, useEffect } from 'react'
export default observer(function CommandPane({
  id,
  active,
  hardwareAcceleration,
  mod,
  style,
  onFocus,
  onClose,
}: {
  id: string
  active: boolean
  hardwareAcceleration: boolean
  mod: string
  style: React.CSSProperties
  onFocus: () => void
  onClose: () => void
}) {
  const pane = useRef<HTMLElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const session = sessions.get(id)!
  const { term, command, project } = session
  useLayoutEffect(() => {
    session.attach(host.current!)
    return () => session.attach()
  }, [session])
  useLayoutEffect(() => {
    if (!active) return
    pane.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    term?.focus()
  }, [active, term])
  useEffect(() => {
    if (hardwareAcceleration && host.current && term) return observeWebgl(host.current, term)
  }, [hardwareAcceleration, term])

  return (
    <section
      style={style}
      ref={pane}
      aria-label={command.name}
      onPointerDown={() => onFocus()}
      onFocus={() => onFocus()}
      className={clsx('command-pane', { focused: active })}
    >
      <header data-tauri-drag-region="" className="heading">
        <b title={command.name + ' · ' + command.script} className="ellipsis">
          {command.name}
        </b>
        <div data-tauri-drag-region="" className="spacer" />
        {session.clearable ? (
          <button
            title={(session.active ? 'Clear scrollback' : 'Clear output') + ' · ' + mod + 'K'}
            onClick={() => {
              session.clear()
              session.term?.focus()
            }}
          >
            <Eraser />
            Clear
          </button>
        ) : null}
        <button
          title={session.active ? 'Close pane · The command keeps running' : 'Close pane'}
          aria-label={'Close ' + command.name + ' pane'}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      <div
        ref={host}
        hidden={!session.term}
        onClick={() => session.term?.focus()}
        className="console"
      />
      {!session.term && session.reason ? (
        <div className="empty">
          <Terminal />
          <h2>{session.phase}</h2> {session.reason}
        </div>
      ) : !session.term ? (
        <div className="empty">
          <Terminal />
          <h2>Ready to run</h2>{' '}
          {active
            ? 'Press ' + mod + 'R to start ' + command.name
            : 'Use Run in the sidebar to start ' + command.name}
        </div>
      ) : null}
      <footer>
        <i className={clsx('dot', session.phase)} />
        {session.phase} <small className="ellipsis">{session.readiness || session.reason}</small>
        <span className="spacer" />
        <small title={command.directory || project.path} className="ellipsis">
          {command.directory || project.path}
        </small>
      </footer>
    </section>
  )
})

import { Check, ChevronDown, ArrowUpFromLine } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import type { Action, Draft, Target } from './review'
import './CommitForm.css'

interface Props {
  draft: Draft
  branch: string
  staged: number
  changes: number
  status: string
  untracked: number
  conflicts: boolean
  pending: Action
  target?: Target
  targetError: string
  onCommit: (action: 'commit' | 'both', stageAllStatus?: string) => void
}

export default observer(function CommitForm({
  draft,
  branch,
  staged,
  changes,
  status,
  untracked,
  conflicts,
  pending,
  target,
  targetError,
  onCommit,
}: Props) {
  const [open, setOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<{
    action: 'commit' | 'both'
    status: string
    destination?: string
  }>()
  const confirmButton = useRef<HTMLButtonElement>(null)
  const [needsMessage, setNeedsMessage] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const split = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const windows = navigator.userAgent.includes('Windows')
  const shortcut = windows ? 'Ctrl+Enter' : '⌘Enter'
  const placeholder = 'Message (' + shortcut + ' to commit on "' + branch + '")'
  const blocked =
    branch === 'Detached HEAD'
      ? 'Check out a branch to commit.'
      : conflicts
        ? 'Resolve conflicts before committing.'
        : !changes
          ? 'No changes to commit.'
          : ''
  const hint = blocked || (needsMessage && !draft.message.trim() ? 'Enter a commit message.' : '')
  const disabled = !!pending || !!blocked
  const destination = target && target.remote + '/' + branch
  const confirming =
    confirmation &&
    confirmation.status === status &&
    !disabled &&
    (confirmation.action === 'commit' || confirmation.destination === destination)
  useEffect(() => {
    if (!confirmation) return
    if (confirming) confirmButton.current?.focus()
    else setConfirmation(undefined)
  }, [confirmation, confirming])
  function cancel() {
    setConfirmation(undefined)
    input.current?.focus()
  }
  const scope = staged
    ? `${staged} staged ${staged === 1 ? 'file' : 'files'}`
    : changes === 1
      ? '1 file'
      : `all ${changes} files`
  const commitLabel = blocked || `Commit ${scope} to ${branch} (${shortcut})`
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!split.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    const first = split.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')
    ;(first ?? toggle.current)?.focus()
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function navigate(event: React.KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      toggle.current?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!open) {
      setOpen(true)
      return
    }
    const items = Array.from(
      split.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'),
    )
    if (!items.length) return
    const i = items.indexOf(event.target as HTMLButtonElement)
    items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
  }
  function submit(action: 'commit' | 'both') {
    setOpen(false)
    if (disabled) return
    if (!draft.message.trim()) {
      setNeedsMessage(true)
      input.current?.focus()
      return
    }
    if (!staged) setConfirmation({ action, status, destination })
    else onCommit(action)
  }
  return (
    <div
      className="commit-form"
      role="group"
      aria-label="Commit changes"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && confirming) {
          event.stopPropagation()
          cancel()
        }
      }}
    >
      <div className="message-input" data-message={draft.message}>
        <textarea
          ref={input}
          aria-label="Commit message"
          placeholder={placeholder}
          title={placeholder}
          rows={1}
          value={draft.message}
          disabled={!!pending}
          onChange={(event) => {
            setConfirmation(undefined)
            setNeedsMessage(false)
            draft.message = event.target.value
          }}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.nativeEvent.isComposing ||
              !(windows ? event.ctrlKey : event.metaKey)
            )
              return
            event.preventDefault()
            if (!event.repeat) submit('commit')
          }}
        />
      </div>
      {confirming ? (
        <div className="confirm-all" role="group" aria-label="Confirm all changes">
          <div id="commit-scope">
            Commit {scope} in this repository on <strong>{branch}</strong>
            {confirmation.action === 'both' && (
              <>
                {' '}
                and push to <strong>{destination}</strong>
              </>
            )}
            ?
            {untracked > 0 && (
              <small>
                Includes {untracked} untracked {untracked === 1 ? 'file' : 'files'}.
              </small>
            )}
          </div>
          <div className="confirm-actions">
            <button className="secondary" onClick={cancel}>
              Cancel
            </button>
            <button
              ref={confirmButton}
              className="confirm-commit"
              aria-describedby="commit-scope"
              onClick={() => {
                setConfirmation(undefined)
                onCommit(confirmation.action, confirmation.status)
              }}
            >
              {confirmation.action === 'both' ? 'Commit All & Push' : 'Commit All'}
            </button>
          </div>
        </div>
      ) : (
        <div
          className="commit-split"
          ref={split}
          onKeyDown={navigate}
          onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
              setOpen(false)
          }}
        >
          <button
            className="commit-main"
            disabled={disabled}
            title={commitLabel}
            onClick={() => submit('commit')}
          >
            <Check />
            {pending === 'commit' || pending === 'both'
              ? 'Committing…'
              : pending === 'push'
                ? 'Pushing…'
                : 'Commit'}
          </button>
          <button
            className="commit-options"
            ref={toggle}
            disabled={!!pending}
            aria-label="More commit actions"
            aria-haspopup="menu"
            aria-expanded={open}
            title="More commit actions"
            onClick={() => setOpen(!open)}
          >
            <ChevronDown />
          </button>
          {open && (
            <div role="menu" aria-label="Commit actions" className="commit-menu">
              <button
                role="menuitem"
                disabled={disabled}
                title={commitLabel}
                onClick={() => submit('commit')}
              >
                <Check />
                Commit
                <span className="spacer" />
                <small>{shortcut}</small>
              </button>
              <button
                role="menuitem"
                disabled={disabled || !target}
                title={destination ? `Commit ${scope} and push to ${destination}` : targetError}
                onClick={() => submit('both')}
              >
                <ArrowUpFromLine />
                Commit &amp; Push
                <span className="spacer" />
                <small className="ellipsis">{destination}</small>
              </button>
              {(blocked || targetError) && (
                <small className="commit-hint">{blocked || targetError}</small>
              )}
            </div>
          )}
        </div>
      )}
      {hint && <small role="status">{hint}</small>}
    </div>
  )
})

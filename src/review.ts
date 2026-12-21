import { computed, observable, reaction, runInAction } from 'mobx'
import { invoke } from '@tauri-apps/api/core'
import { parseStatus, type Project, type Change } from './model'
import { changeSummary, readLineStats, type Stats, type ChangeSummary } from './gitStats'
import { reviewBook } from './reviewBook'
import { savedDiffView } from './configuration'
import type { Preview } from './Patch'
export type Target = { remote: string; publish: boolean }
export const documentViews = ['Diff', 'Raw', 'Preview'] as const
type View = (typeof documentViews)[number]
export type Draft = { message: string }
export type Action = 'commit' | 'both' | 'push' | 'stage' | ''
const drafts = new Map<string, Draft>()
// A push can outlive its pane. Keep its progress and result available when the user returns.
function actionState() {
  return observable({ pending: '' as Action, notice: '', failure: '', branch: '' })
}
const active = new WeakMap<Project, ReturnType<typeof actionState>>()
export function createReview(
  project: Project,
  onSummary: (path: string, summary?: ChangeSummary) => void,
) {
  const state = observable(
    {
      root: '',
      status: '',
      branch: '',
      files: [] as Change[],
      selected: '',
      problem: '',
      ready: false,
      mode: savedDiffView(),
      reviewingAll: false,
      view: 'Diff' as View,
      source: undefined as string | undefined,
      readError: '',
      stats: undefined as Stats | undefined,
      patch: undefined as Preview | undefined,
      ahead: 0,
      unborn: false,
      target: undefined as Target | undefined,
      targetError: '',
    },
    {},
    { deep: false },
  )
  const actions = active.get(project) ?? actionState()
  active.set(project, actions)
  const book = computed(() => reviewBook(project, state.root, state.branch))
  const current = computed(() => state.files.find((f) => f.key === state.selected))
  const markdown = computed(() => /\.(md|markdown|mdown|mkd)$/i.test(current.get()?.path ?? ''))
  const reading = computed(() => markdown.get() && state.view !== 'Diff')
  const draftKey = () => JSON.stringify([state.root, state.branch])
  function draft() {
    const key = draftKey()
    let result = drafts.get(key)
    if (!result) {
      result = observable({ message: '' })
      drafts.set(key, result)
    }
    return result
  }
  let stopped = false
  function dismiss() {
    actions.notice = ''
    actions.failure = ''
  }
  async function refreshTarget(n: number, root: string, branch: string) {
    if (branch === 'Detached HEAD') return
    try {
      const next = await invoke<Target>('push_target', { root, branch })
      if (n === seq) {
        state.target = next
        state.targetError = ''
      }
    } catch (e) {
      if (n === seq) {
        state.target = undefined
        state.targetError = String(e)
      }
    }
  }
  function clearPreview() {
    state.patch = undefined
    state.source = undefined
    state.readError = ''
  }
  let queued = false
  let refreshing = false,
    seq = 0,
    previewSeq = 0
  async function refreshStats(n: number, dir: string, changes: Change[]) {
    const next = await readLineStats(dir, changes, true)
    if (n !== seq) return
    book.get().reconcile(changes, next)
    state.stats = next
    onSummary(project.path, changeSummary(changes, next))
  }
  async function refresh() {
    if (stopped || actions.pending) return
    if (refreshing) {
      queued = true
      return
    }
    const n = ++seq
    refreshing = true
    try {
      const [dir, data] = await invoke<[string, string]>('status', { path: project.path })
      if (n !== seq) return
      const repo = parseStatus(data)
      runInAction(() => {
        state.status = data
        if (state.branch !== repo.branch || state.root !== dir) {
          state.stats = undefined
          state.target = undefined
          state.targetError = 'Checking the push destination…'
          if (actions.branch !== repo.branch) dismiss()
          actions.branch = repo.branch
        }
        state.branch = repo.branch
        state.root = dir
        state.files = repo.files
        if (!repo.files.length) state.reviewingAll = false
        state.ahead = repo.ahead
        state.unborn = repo.unborn
        if (state.branch === 'Detached HEAD') {
          state.target = undefined
          state.targetError = 'Check out a branch first.'
        }
        state.problem = ''
        state.ready = true
        if (!current.get()) {
          state.selected = repo.files.find((f) => f.staged)?.key ?? repo.files[0]?.key ?? ''
          clearPreview()
        }
      })
      await Promise.all([
        refreshTarget(n, dir, repo.branch),
        refreshStats(n, dir, repo.files),
        refreshPreview(),
      ])
    } catch (e) {
      if (n === seq) {
        state.problem = String(e)
        state.branch = ''
        onSummary(project.path)
      }
    } finally {
      if (n === seq) {
        refreshing = false
        if (queued) {
          queued = false
          void refresh()
        }
      }
    }
  }
  async function refreshPreview() {
    const n = ++previewSeq
    if (state.reviewingAll) return
    const dir = state.root
    const file = current.get()
    try {
      if (file && reading.get()) {
        try {
          const text = await invoke<string>('markdown', { root: dir, file })
          if (n === previewSeq) {
            state.source = text
            state.readError = ''
          }
        } catch (e) {
          if (n === previewSeq) state.readError = String(e)
        }
      } else if (file) {
        const next = await invoke<Preview>('diff', {
          root: dir,
          file,
          full: state.mode === 'Full File',
        })
        if (n === previewSeq) state.readError = ''
        if (
          n === previewSeq &&
          (state.patch?.text !== next.text ||
            state.patch.images ||
            next.images ||
            state.patch.compact !== next.compact ||
            state.patch.truncated !== next.truncated)
        )
          state.patch = next
      }
    } catch (e) {
      if (n === previewSeq) state.readError = String(e)
    }
  }
  function choose(f: Change) {
    if (state.reviewingAll || current.get()?.key !== f.key) {
      state.reviewingAll = false
      state.selected = f.key
      clearPreview()
      void refreshPreview()
    }
  }

  async function perform(action: Action, run: () => Promise<void>) {
    if (stopped || actions.pending) return
    actions.pending = action
    ++seq
    refreshing = queued = false
    ++previewSeq
    dismiss()
    try {
      await run()
    } catch (e) {
      actions.failure = String(e)
    } finally {
      actions.pending = ''
    }
  }
  function toggle(file: Change) {
    if (file.status === '!') return
    return perform('stage', async () => {
      await invoke('toggle', { root: state.root, file })
      if (state.selected === file.key) {
        state.selected = (file.staged ? '-' : '+') + file.path
        clearPreview()
      }
    })
  }
  function toggleHunk(file: Change, expected: string, index: number) {
    return perform('stage', () =>
      invoke<void>('toggle_hunk', { root: state.root, file, expected, index }),
    )
  }
  function stageAll(unstage: boolean) {
    return perform('stage', async () => {
      await invoke('stage_all', { root: state.root, unstage })
      const file = current.get()
      if (file) {
        state.selected = (unstage ? '-' : '+') + file.path
        clearPreview()
      }
    })
  }
  function submit(action: 'commit' | 'both' | 'push', stageAllStatus?: string) {
    const { root, branch, target, files } = state
    const note = draft()
    const message = note.message.trim()
    if (action !== 'commit' && !target) return
    if (
      action !== 'push' &&
      (!message ||
        !files.length ||
        branch === 'Detached HEAD' ||
        files.some((f) => f.status === '!'))
    )
      return
    if (action !== 'push') {
      const staged = files.some((f) => f.staged)
      if (stageAllStatus === undefined ? !staged : staged || stageAllStatus !== state.status) return
    }
    return perform(action, async () => {
      if (action !== 'push') {
        await invoke('commit', { root, branch, message, stageAllStatus })
        note.message = ''
        drafts.delete(draftKey())
        actions.notice = 'Committed to ' + branch + '.'
      }
      if (action !== 'commit' && target) {
        actions.pending = 'push'
        try {
          await invoke('push', { root, branch, destination: target })
          actions.notice = 'Pushed to ' + target.remote + '/' + branch + '.'
        } catch (e) {
          actions.failure =
            (action === 'both' ? 'Committed locally. ' : '') + 'Push failed. ' + String(e)
        }
      }
    })
  }
  function switchView(next: View) {
    const previous = state.view
    state.view = next
    if (next !== 'Diff' && previous !== 'Diff') return
    clearPreview()
    void refreshPreview()
  }
  function toggleReviewAll() {
    state.reviewingAll = !state.reviewingAll
    state.view = 'Diff'
    clearPreview()
    void refreshPreview()
  }
  function switchMode(next: string) {
    const reload = state.mode === 'Full File' || next === 'Full File'
    if (next === 'Full File') state.reviewingAll = false
    state.mode = next
    localStorage.setItem('view', next)
    if (!reload) return
    state.patch = undefined
    void refreshPreview()
  }
  function tick() {
    if (!refreshing && !actions.pending && document.hasFocus()) void refresh()
  }
  function start() {
    stopped = false
    refreshing = queued = false
    const stopWatching = reaction(
      () => actions.pending,
      (pending) => {
        if (!pending) void refresh()
      },
      { fireImmediately: true },
    )
    window.addEventListener('focus', tick)
    return () => {
      stopWatching()
      stopped = true
      ++seq
      ++previewSeq
      window.removeEventListener('focus', tick)
    }
  }
  return {
    state,
    actions,
    book,
    current,
    markdown,
    reading,
    refresh,
    start,
    choose,
    toggle,
    toggleHunk,
    toggleReviewAll,
    stageAll,
    switchView,
    switchMode,
    submit,
    draft,
    dismiss,
  }
}

import { invoke } from '@tauri-apps/api/core'
import { sessions } from './sessions'
import { observable } from 'mobx'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

export function startCommands(resume?: string[] | null) {
  const ids = resume && new Set(resume)
  sessions.forEach((s, id) => {
    if (!(ids ? ids.has(id) : s.command.autoStart)) return
    // An installer can fail before a slow PTY has finished shutting down.
    if (s.phase === 'Stopping') s.stop(true)
    else void s.start()
  })
}

export function createUpdates() {
  const state = observable(
    {
      available: null as Update | null,
      checking: false,
      installing: false,
      status: '',
      installed: false,
    },
    {},
    { deep: false },
  )

  async function checkForUpdates() {
    if (state.checking || state.installing || state.installed) return
    state.checking = true
    state.status = 'Checking GitHub for updates…'
    try {
      const next = await check({ timeout: 15_000 })
      const previous = state.available
      state.available = next
      state.status = next ? `Version ${next.version} is available.` : 'Project Hub is up to date.'
      await previous?.close()
    } catch {
      state.status = 'Couldn’t check GitHub for updates. Try again later.'
    } finally {
      state.checking = false
    }
  }

  async function installUpdate(approve: () => Promise<boolean>, stopCommands: () => Promise<void>) {
    const update = state.available
    if (!update || state.checking || state.installing) return
    let resume: string[] | undefined
    state.installing = true
    try {
      if (!(await approve())) return
      state.status = 'Downloading update…'
      let total = 0
      let received = 0
      await update.download(
        (event) => {
          if (event.event === 'Started') total = event.data.contentLength ?? 0
          if (event.event === 'Progress' && total) {
            received += event.data.chunkLength
            state.status = `Downloading update… ${Math.floor((100 * received) / total)}%`
          }
        },
        { timeout: 300_000 },
      )
      // Tauri has verified the download. Windows exits directly from install().
      state.status = 'Installing update…'
      const commands = Array.from(sessions.values())
        .filter((s) => s.resumeAfterUpdate)
        .map((s) => s.command.id)
      await invoke('save_update_session', { version: update.version, commands })
      resume = commands
      await stopCommands()
      await update.install()
      state.installed = true
      state.available = null
      state.status = 'Restarting Project Hub…'
      await relaunch()
    } catch {
      state.status = state.installed
        ? 'Update installed. Quit and reopen Project Hub to finish.'
        : 'Couldn’t install the update. Try again or download the installer from GitHub.'
      if (!state.installed) {
        state.available = null
        if (resume) {
          await invoke('take_update_session').catch(() => {})
          startCommands(resume)
        }
      }
    } finally {
      state.installing = false
      if (!state.available) await update.close()
    }
  }

  return { state, checkForUpdates, installUpdate }
}

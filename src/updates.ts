import { shallowRef } from 'vue'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

export function useUpdates() {
  const available = shallowRef<Update | null>(null)
  const checking = shallowRef(false)
  const installing = shallowRef(false)
  const status = shallowRef('')
  const installed = shallowRef(false)

  async function checkForUpdates() {
    if (checking.value || installing.value || installed.value) return
    checking.value = true
    status.value = 'Checking GitHub for updates…'
    try {
      const next = await check({ timeout: 15_000 })
      const previous = available.value
      available.value = next
      status.value = next ? `Version ${next.version} is available.` : 'Project Hub is up to date.'
      await previous?.close()
    } catch {
      status.value = 'Couldn’t check GitHub for updates. Try again later.'
    } finally {
      checking.value = false
    }
  }

  async function installUpdate(approve: () => Promise<boolean>, stopCommands: () => Promise<void>) {
    const update = available.value
    if (!update || checking.value || installing.value) return
    installing.value = true
    try {
      if (!(await approve())) return
      status.value = 'Downloading update…'
      let total = 0
      let received = 0
      await update.download(
        (event) => {
          if (event.event === 'Started') total = event.data.contentLength ?? 0
          if (event.event === 'Progress' && total) {
            received += event.data.chunkLength
            status.value = `Downloading update… ${Math.floor((100 * received) / total)}%`
          }
        },
        { timeout: 300_000 },
      )
      // Tauri has verified the download. Windows exits directly from install().
      status.value = 'Installing update…'
      await stopCommands()
      await update.install()
      installed.value = true
      available.value = null
      status.value = 'Restarting Project Hub…'
      await relaunch()
    } catch {
      status.value = installed.value
        ? 'Update installed. Quit and reopen Project Hub to finish.'
        : 'Couldn’t install the update. Try again or download the installer from GitHub.'
      if (!installed.value) available.value = null
    } finally {
      installing.value = false
      if (!available.value) await update.close()
    }
  }

  return { available, checking, installing, installed, status, checkForUpdates, installUpdate }
}

import { highlight } from './highlight'

self.onmessage = async ({ data: { id, path, source } }) => {
  const tokens = await highlight(path, source).catch(() => undefined)
  self.postMessage({ id, tokens })
}

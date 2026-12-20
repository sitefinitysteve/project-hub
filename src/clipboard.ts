// Some system webviews don't expose the async clipboard API on a custom URL scheme.
export async function copyPreview(field: HTMLTextAreaElement | null) {
  if (!field) return
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(field.value)
      return
    } catch {
      // Keep the text selected for manual copying if the native action is unavailable too.
    }
  }
  field.focus()
  field.select()
  if (!document.execCommand('copy')) throw new Error('Use the Copy shortcut on the selected text.')
}

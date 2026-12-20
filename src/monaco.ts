import { editor, Uri } from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker'

self.MonacoEnvironment = {
  getWorker(_, label) {
    switch (label) {
      case 'json':
        return new JsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new HtmlWorker()
      case 'typescript':
      case 'javascript':
        return new TypeScriptWorker()
      default:
        return new EditorWorker()
    }
  },
}

function language(path: string) {
  if (/(^|\/)\.env($|\.)|\.toml$/i.test(path)) return 'ini'
  if (/\.(vue|svelte|astro)$/i.test(path)) return 'html'
  if (/(^|\/)composer\.lock$/i.test(path)) return 'json'
  // Monaco infers other languages from the model URI.
}

export function openEditor(
  host: HTMLElement,
  path: string,
  text: string,
  changed: (version: number) => void,
) {
  const model = editor.createModel(text, language(path), Uri.file('/' + path))
  try {
    const instance = editor.create(host, {
      model,
      ariaLabel: path,
      theme: 'vs-dark',
      automaticLayout: true,
      fontFamily: 'Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 20,
      padding: { top: 10, bottom: 10 },
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      links: false,
    })
    const version = () => model.getAlternativeVersionId()
    model.onDidChangeContent(() => changed(version()))
    instance.focus()
    return {
      version,
      text: () => model.getValue(undefined, true),
      focus: () => instance.focus(),
      dispose() {
        instance.dispose()
        model.dispose()
      },
    }
  } catch (error) {
    model.dispose()
    throw error
  }
}

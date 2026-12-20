import { readFileSync, readdirSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Monaco ships offline and loads only when the user edits a file.
const editorLimitKB = 4200

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'app-chunk-budget',
      apply: 'build',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          if (chunk.isDynamicEntry && chunk.facadeModuleId?.endsWith('/src/monaco.ts')) continue
          const size = Buffer.byteLength(chunk.code) / 1000
          if (size > 500 && size <= editorLimitKB)
            this.warn(
              `${chunk.fileName} is ${size.toFixed(1)} kB after minification (limit 500 kB).`,
            )
        }
      },
    },
    {
      name: 'trim-file-icons',
      enforce: 'pre',
      load(id) {
        if (!id.replaceAll('\\', '/').endsWith('/material-icon-theme/dist/material-icons.json'))
          return
        const data = JSON.parse(readFileSync(id, 'utf8')) as {
          fileNames: Record<string, string>
          fileExtensions: Record<string, string>
          iconDefinitions: Record<string, { iconPath: string }>
        }
        const iconDefinitions: Record<string, { iconPath: string }> = {}
        for (const [key, value] of Object.entries(data.iconDefinitions)) {
          if (key.startsWith('folder') || key.endsWith('_light')) continue
          const file = value.iconPath.slice(value.iconPath.lastIndexOf('/') + 1)
          if (file !== `${key}.svg`) iconDefinitions[key] = { iconPath: file }
        }
        return JSON.stringify({
          fileNames: data.fileNames,
          fileExtensions: data.fileExtensions,
          iconDefinitions,
        })
      },
    },
    {
      name: 'offline-assets',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'monaco-notices.txt',
          source: readFileSync('node_modules/monaco-editor/ThirdPartyNotices.txt'),
        })
        // Ship SVGs as local assets so opening the tree only loads visible icons.
        const dir = 'node_modules/material-icon-theme/icons'
        for (const name of readdirSync(dir)) {
          if (name.startsWith('folder') || name.endsWith('_light.svg') || !name.endsWith('.svg'))
            continue
          this.emitFile({
            type: 'asset',
            fileName: 'file-icons/' + name,
            source: readFileSync(dir + '/' + name),
          })
        }
      },
    },
  ],
  worker: {
    format: 'es',
    // Vite's main license report excludes worker chunks.
    plugins: () => [
      {
        name: 'worker-licenses',
        generateBundle(_, bundle) {
          const packages = new Set<string>()
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== 'chunk') continue
            for (const id of chunk.moduleIds) {
              const dir = id
                .replaceAll('\\', '/')
                .match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
              // Monaco is already included in the main license report.
              if (dir && !dir.endsWith('/node_modules/monaco-editor')) packages.add(dir)
            }
          }
          if (!packages.size) return
          const notices = [...packages].sort().map((dir) => {
            const license = readdirSync(dir).find((name) => /^license(\.|$)/i.test(name))
            if (!license) return ''
            const name = dir.split('/node_modules/').pop()
            return '## ' + name + '\n\n' + readFileSync(dir + '/' + license, 'utf8')
          })
          this.emitFile({
            type: 'asset',
            fileName: 'worker-licenses.md',
            source: notices.join('\n\n'),
          })
        },
      },
    ],
  },
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    // Vite reports anything above this. The plugin keeps all other chunks at 500 kB.
    chunkSizeWarningLimit: editorLimitKB,
    license: { fileName: 'third-party-licenses.md' },
    outDir: 'web-dist',
    target: ['safari17', 'chrome120'],
  },
})

import { readFileSync, readdirSync } from 'node:fs'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [
    vue(),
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
    license: { fileName: 'third-party-licenses.md' },
    outDir: 'web-dist',
    target: ['safari17', 'chrome120'],
  },
})

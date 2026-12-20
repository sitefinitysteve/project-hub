import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { fileIcon, fileIconUrl } from './fileIcons'

it('uses filename and compound extension associations before generic extensions', () => {
  const examples = {
    'package.json': 'nodejs',
    'package-lock.json': 'npm',
    'composer.json': 'php_elephant',
    'composer.lock': 'lock',
    'CLAUDE.md': 'claude',
    'AGENTS.md': 'agent',
    'README.md': 'readme',
    'phpunit.xml': 'phpunit',
    'phpstan-baseline.neon': 'phpstan',
    artisan: 'laravel',
    'resources/views/index.blade.php': 'laravel',
    'src/App.vue': 'vue',
    'src/types.d.ts': 'typescript-def',
    'tsconfig.native.json': 'tsconfig',
    'vite.config.js': 'vite',
    'tailwind.config.js.bak': 'tailwindcss',
    '.gitignore': 'git',
    '.env.example': 'tune',
    'bun.lock': 'bun',
    '.editorconfig': 'editorconfig',
    'main.php': 'php',
    'unknown.custom123': 'file',
    constructor: 'file',
    'C:\\app\\FILE.JSON': 'json',
  }
  for (const [name, icon] of Object.entries(examples)) {
    expect(fileIcon(name), name).toBe(icon)
    expect(existsSync('.' + fileIconUrl(name)), name).toBe(true)
  }
})

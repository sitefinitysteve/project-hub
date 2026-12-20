import {
  fileExtensions,
  fileNames,
  iconDefinitions,
} from 'material-icon-theme/dist/material-icons.json'
import { basename } from './model'

const names = new Map(
  Object.entries({
    ...fileNames,
    'auth.json': 'key',
    'boost.json': 'laravel',
    'claude.md': 'claude',
    'composer.json': 'php_elephant',
    'composer.lock': 'lock',
    'package-lock.json': 'npm',
    'phpstan-baseline.neon': 'phpstan',
    '.mcp.json': 'robot',
    'mcp.json': 'robot',
  }),
)
const extensions = new Map(Object.entries(fileExtensions))
const definitions = new Map(Object.entries(iconDefinitions))

export function fileIcon(path: string) {
  const name = basename(path)
    .toLowerCase()
    .replace(/\.bak$/, '')
  const exact = names.get(name)
  if (exact) return exact
  if (/^\.env\./.test(name)) return 'tune'
  if (/^tsconfig\..+\.json$/.test(name)) return 'tsconfig'
  // Try compound extensions such as blade.php and d.ts before php and ts.
  const parts = name.split('.')
  while (parts.length > 1) {
    parts.shift()
    const icon = extensions.get(parts.join('.'))
    if (icon) return icon
  }
  return 'file'
}

export function fileIconUrl(path: string) {
  const icon = definitions.get(fileIcon(path)) ?? iconDefinitions.file
  const base = import.meta.env.DEV ? '/node_modules/material-icon-theme/icons/' : '/file-icons/'
  return base + basename(icon.iconPath)
}

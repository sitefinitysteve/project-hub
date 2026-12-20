import {
  fileExtensions,
  fileNames,
  iconDefinitions,
} from 'material-icon-theme/dist/material-icons.json'
import { basename } from './model'

const customNames: Record<string, string> = {
  'auth.json': 'key',
  'boost.json': 'laravel',
  'claude.md': 'claude',
  'composer.json': 'php_elephant',
  'composer.lock': 'lock',
  'package-lock.json': 'npm',
  'phpstan-baseline.neon': 'phpstan',
  '.mcp.json': 'robot',
  'mcp.json': 'robot',
}
const names = fileNames as Record<string, string>
const extensions = fileExtensions as Record<string, string>
const definitions = iconDefinitions as Record<string, { iconPath: string }>

export function fileIcon(path: string) {
  const name = basename(path)
    .toLowerCase()
    .replace(/\.bak$/, '')
  if (Object.hasOwn(customNames, name)) return customNames[name]
  if (Object.hasOwn(names, name)) return names[name]
  if (name.startsWith('.env.')) return 'tune'
  if (name.startsWith('tsconfig.') && name.endsWith('.json') && name.length > 14) return 'tsconfig'
  // Try compound extensions such as blade.php and d.ts before php and ts.
  let dot = name.indexOf('.')
  while (dot !== -1) {
    const ext = name.slice(dot + 1)
    if (Object.hasOwn(extensions, ext)) return extensions[ext]
    dot = name.indexOf('.', dot + 1)
  }
  return 'file'
}

export function fileIconUrl(path: string) {
  const icon = fileIcon(path)
  const file = Object.hasOwn(definitions, icon)
    ? basename(definitions[icon].iconPath)
    : `${icon}.svg`
  const base = import.meta.env.DEV ? '/node_modules/material-icon-theme/icons/' : '/file-icons/'
  return base + file
}

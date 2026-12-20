import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { basename } from './model'

const grammars = {
  xml: () => import('shiki/langs/xml.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  astro: () => import('shiki/langs/astro.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  sass: () => import('shiki/langs/sass.mjs'),
  less: () => import('shiki/langs/less.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  json5: () => import('shiki/langs/json5.mjs'),
  jsonl: () => import('shiki/langs/jsonl.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  dotenv: () => import('shiki/langs/dotenv.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  blade: () => import('shiki/langs/blade.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  mdx: () => import('shiki/langs/mdx.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  bat: () => import('shiki/langs/bat.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  dart: () => import('shiki/langs/dart.mjs'),
  razor: () => import('shiki/langs/razor.mjs'),
}

type Language = keyof typeof grammars
const aliases: Record<string, Language> = {
  'composer.lock': 'json',
  'bun.lock': 'jsonc',
  'cargo.lock': 'toml',
  'phpunit.xml.dist': 'xml',
  '.editorconfig': 'ini',
  '.gitconfig': 'ini',
  '.npmrc': 'ini',
  artisan: 'php',
  dockerfile: 'docker',
  makefile: 'make',
  gemfile: 'ruby',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  htm: 'html',
  svg: 'xml',
  csproj: 'xml',
  xaml: 'xml',
  plist: 'xml',
  cshtml: 'razor',
  yml: 'yaml',
  neon: 'yaml',
  md: 'markdown',
  mdown: 'markdown',
  mkd: 'markdown',
  phtml: 'php',
  rs: 'rust',
  py: 'python',
  rb: 'ruby',
  kt: 'kotlin',
  cs: 'csharp',
  h: 'c',
  hpp: 'cpp',
  cc: 'cpp',
  sh: 'shellscript',
  zsh: 'shellscript',
  bash: 'shellscript',
  bashrc: 'shellscript',
  zshrc: 'shellscript',
  ps1: 'powershell',
  cmd: 'bat',
  gql: 'graphql',
  patch: 'diff',
}
export function fileLanguage(path: string): Language | undefined {
  const name = basename(path)
    .toLowerCase()
    .replace(/\.bak$/, '')
  if (/^\.env($|\.)/.test(name)) return 'dotenv'
  if (name.endsWith('.blade.php')) return 'blade'
  if (/^dockerfile\./.test(name)) return 'docker'
  if (/^tsconfig(\..+)?\.json$/.test(name)) return 'jsonc'
  if (Object.hasOwn(aliases, name)) return aliases[name]
  const ext = name.split('.').pop()!
  if (Object.hasOwn(aliases, ext)) return aliases[ext]
  if (Object.hasOwn(grammars, ext)) return ext as Language
}

export interface Token {
  content: string
  color?: string
}

const highlighter = createHighlighterCore({
  themes: [import('shiki/themes/dark-plus.mjs')],
  langs: [],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
})

export async function highlight(path: string, source: string) {
  const lang = fileLanguage(path)
  if (!lang) return
  const engine = await highlighter
  if (!engine.getLoadedLanguages().includes(lang)) await engine.loadLanguage(grammars[lang]())
  const lines = engine.codeToTokensBase(source, {
    lang,
    theme: 'dark-plus',
    tokenizeMaxLineLength: 4096,
    // First-use grammar compilation can exhaust the line budget on a short preview.
    tokenizeTimeLimit: source.length <= 1024 ? 200 : 50,
  })
  // Slice the original text so line endings, empty lines and copied text stay intact.
  const tokens: Token[] = []
  let start = 0
  let color: string | undefined
  for (const line of lines) {
    for (const token of line) {
      if (color === token.color) continue
      if (start < token.offset) tokens.push({ content: source.slice(start, token.offset), color })
      start = token.offset
      color = token.color
      // Keep large lockfiles readable without creating an unbounded number of DOM nodes.
      if (tokens.length > 20000) return
    }
  }
  tokens.push({ content: source.slice(start), color })
  return tokens
}

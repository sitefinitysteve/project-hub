import { expect, it } from 'vitest'
import { fileLanguage, highlight } from './highlight'

it('resolves configuration, extensionless, and compound filenames', () => {
  expect(fileLanguage('api/ARTISAN')).toBe('php')
  expect(fileLanguage('resources/card.blade.php')).toBe('blade')
  expect(fileLanguage('.env.testing')).toBe('dotenv')
  expect(fileLanguage('composer.lock')).toBe('json')
  expect(fileLanguage('tsconfig.native.json')).toBe('jsonc')
  expect(fileLanguage('phpunit.xml.dist')).toBe('xml')
  expect(fileLanguage('C:\\src\\App.VUE')).toBe('vue')
  expect(fileLanguage('config.php.bak')).toBe('php')
  expect(fileLanguage('file.constructor')).toBeUndefined()
})

it.each([
  [
    'phpunit.xml',
    '<?xml version="1.0"?>\r\n\r\n<phpunit colors="true">\r\n  <!-- test -->\r\n</phpunit>\r\n',
  ],
  ['app.php', '<?php echo "Hi"; // demo\n'],
  ['.env.example', 'APP_ENV="testing"\n'],
  ['App.vue', '<script setup lang="ts">\nconst title = "Ready"\n</script>\n'],
  ['index.blade.php', '<p>{{ $title }}</p>'],
  ['package.json', '{"test":true,"content":"<br>"}'],
  ['src/main.rs', 'fn main() { println!("hi"); }'],
])('highlights %s without changing the text', async (file, source) => {
  const tokens = await highlight(file, source)
  expect(tokens?.map((t) => t.content).join('')).toBe(source)
  expect(new Set(tokens?.map((t) => t.color)).size).toBeGreaterThan(1)
})

it('falls back to plain text for unknown files', async () => {
  expect(await highlight('unknown.custom123', '<div>text</div>')).toBeUndefined()
})

import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'

const read = (file) => readFileSync(file, 'utf8')
const json = (file) => JSON.parse(read(file))
const { version } = json('package.json')
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Use a stable x.y.z version')

const config = 'src-tauri/tauri.conf.json'
const manifest = 'src-tauri/Cargo.toml'
// npm version runs this hook after updating package.json and package-lock.json.
if (process.argv.includes('--sync')) {
  for (const [path, pattern] of [
    [config, /^  "version": "[^"]+"/m],
    [manifest, /^version = "[^"]+"/m],
  ]) {
    const text = read(path)
    assert.match(text, pattern)
    writeFileSync(
      path,
      text.replace(pattern, (line) => line.replace(/"[^"]+"$/, '"' + version + '"')),
    )
  }
  execFileSync('cargo', ['update', '--offline', '--manifest-path', manifest, '-p', 'project-hub'], {
    stdio: 'inherit',
  })
}
const lock = json('package-lock.json')
assert.equal(lock.version, version, 'package-lock.json version')
assert.equal(lock.packages[''].version, version, 'npm root version')
assert.equal(json(config).version, version, 'Tauri version')
assert.equal(read(manifest).match(/^version = "([^"]+)"/m)?.[1], version, 'Cargo version')
assert.equal(
  read('src-tauri/Cargo.lock').match(/^name = "project-hub"\nversion = "([^"]+)"/m)?.[1],
  version,
  'Cargo.lock version',
)
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, 'v' + version, 'Release tag must match the app version')
}
console.log(version)

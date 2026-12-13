import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(join(root, 'chrome-extension/extension/manifest.json'), 'utf8'))
const name = `chrome-extension-${manifest.version}.zip`
const buildAt = (...args) => {
  const out = mkdtempSync(join(tmpdir(), 'cx-'))
  execFileSync(process.execPath, [join(root, 'scripts/build-chrome-extension.mjs'), '--out', out, ...args], { stdio: 'ignore' })
  return join(out, name)
}
const build = (...args) => readFileSync(buildAt(...args))
const manifestOf = (file) => JSON.parse(execFileSync('unzip', ['-p', file, 'manifest.json'], { encoding: 'utf8' }))

test('one version: the package names Taskdesk\'s version (X.Y.Z of package.json), the store number stays', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const m = manifestOf(buildAt())
  assert.equal(m.version, manifest.version)
  assert.equal(m.version_name, /^\d+\.\d+\.\d+/.exec(pkg)[0])
})

test('the same files and version name give the same bytes; an empty name leaves version_name out (packages from before)', () => {
  assert.ok(build('--version-name', '0.5.0').equals(build('--version-name', '0.5.0')))
  assert.ok(!build('--version-name', '0.5.0').equals(build('--version-name', '0.6.0')))
  const plain = manifestOf(buildAt('--version-name', ''))
  assert.equal(plain.version, manifest.version)
  assert.equal(plain.version_name, undefined)
  assert.throws(() => build('--version-name', '0.5.0-beta.2'))
})

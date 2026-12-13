// Watcher file tailing (lib/watch.mjs): truncation resets offset and partial line buffer,
// and missing/rotated files (ENOENT) reset state instead of crashing the watcher.
// Run: node --test test/watch.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckwatch-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
fs.mkdirSync(process.env.TASKDESK_KIT_HOME, { recursive: true })

// Fake osascript so onLimit never invokes macOS dialogs.
const fakeBin = path.join(root, 'fakebin')
fs.mkdirSync(fakeBin, { recursive: true })
fs.writeFileSync(
  path.join(fakeBin, 'osascript'),
  '#!/bin/sh\ncase "$*" in *"display dialog"*) echo "button returned:Not now, gave up:false";; esac\n',
  { mode: 0o755 },
)
const origPath = process.env.PATH
process.env.PATH = `${fakeBin}:${origPath}`

const limits = await import('../lib/limits.mjs')
const watch = await import('../lib/watch.mjs')

const H = 3600e3
const clearLimits = () => fs.rmSync(limits.LIMITS_FILE, { force: true })
const writeAccounts = () =>
  fs.writeFileSync(
    path.join(process.env.TASKDESK_KIT_HOME, 'accounts.json'),
    JSON.stringify({ active: 'a@example.com', accounts: [{ email: 'a@example.com' }, { email: 'b@example.com' }] }),
  )

const rateLimitLine = (now = Date.now()) => {
  const reset = new Date(now + 2 * 24 * H)
  const month = reset.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  const day = reset.toLocaleString('en-US', { day: 'numeric', timeZone: 'UTC' })
  return JSON.stringify({
    timestamp: new Date(now).toISOString(),
    entrypoint: 'cli',
    isApiErrorMessage: true,
    error: 'rate_limit',
    message: { content: `You've hit your weekly limit · resets ${month} ${day} at 3am (UTC)` },
  })
}

const releaseLine = (now = Date.now()) =>
  JSON.stringify({
    timestamp: new Date(now).toISOString(),
    entrypoint: 'cli',
    isMeta: true,
    usageLimitNote: 'release',
  })

const enoent = () => Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })

writeAccounts()

test.after(() => {
  process.env.PATH = origPath
  fs.rmSync(root, { recursive: true, force: true })
})

test('check reads new data from offset 0 and drops stale partial line after truncation', () => {
  clearLimits()
  const file = path.join(root, 'truncated.jsonl')
  // Initial content larger than the post-truncation file, ending with an incomplete line.
  fs.writeFileSync(file, `${'x'.repeat(600)}\n{"stale":"prefix`)
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null)

  // Truncate and replace with a shorter file containing a fresh rate_limit line.
  fs.writeFileSync(file, `${rateLimitLine()}\n`)
  watch._check(file)
  assert.ok(limits.blockOf('a@example.com'), 'new line written after truncation must be read from offset 0')
})

test('check clears stale partial line when file is truncated to 0 bytes', () => {
  clearLimits()
  const file = path.join(root, 'truncated-empty.jsonl')
  fs.writeFileSync(file, `${'y'.repeat(300)}\n{"incomplete":`)
  watch._check(file)

  // Truncate to empty, then later append a valid release line.
  fs.truncateSync(file, 0)
  watch._check(file)

  limits.block('a@example.com', Date.now() + H, 'test')
  fs.writeFileSync(file, `${releaseLine()}\n`)
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null, 'stale partial buffer must not corrupt line appended after truncation')
})

test('check resets offset and partial state when a watched file disappears', () => {
  clearLimits()
  const file = path.join(root, 'removed.jsonl')
  fs.writeFileSync(file, `${'z'.repeat(400)}\n{"stale":`)
  watch._check(file)

  fs.unlinkSync(file)
  assert.doesNotThrow(() => watch._check(file))

  // Recreate at the same path with size >= old offset; must read from 0 with clean partial buffer.
  limits.block('a@example.com', Date.now() + H, 'test')
  fs.writeFileSync(file, `${releaseLine()}\n${'w'.repeat(400)}\n`)
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null, 'recreated file must be read from offset 0 without stale partial data')
})

test('check handles ENOENT during openSync without throwing and resets file state', t => {
  clearLimits()
  const file = path.join(root, 'race-open.jsonl')
  fs.writeFileSync(file, `${'a'.repeat(200)}\n{"stale":`)
  watch._check(file)

  // Grow file so check reaches openSync, then simulate file disappearing before openSync.
  fs.appendFileSync(file, 'more\n')
  const openMock = t.mock.method(fs, 'openSync', () => {
    throw enoent()
  })
  assert.doesNotThrow(() => watch._check(file))
  openMock.mock.restore()

  // Subsequent check on recreated file starts cleanly from offset 0.
  limits.block('a@example.com', Date.now() + H, 'test')
  fs.writeFileSync(file, `${releaseLine()}\n`)
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null)
})

test('check handles ENOENT during readSync, closes fd, and resets file state', t => {
  clearLimits()
  const file = path.join(root, 'race-read.jsonl')
  fs.writeFileSync(file, `${releaseLine()}\n`)

  const closeSpy = t.mock.method(fs, 'closeSync')
  const readMock = t.mock.method(fs, 'readSync', () => {
    throw enoent()
  })
  assert.doesNotThrow(() => watch._check(file))
  assert.equal(closeSpy.mock.callCount(), 1, 'fd must be closed even when readSync throws ENOENT')
  readMock.mock.restore()
  closeSpy.mock.restore()
})

test('check handles ENOENT thrown by statSync without throwing', t => {
  clearLimits()
  const file = path.join(root, 'race-stat.jsonl')
  fs.writeFileSync(file, `${'b'.repeat(200)}\n{"stale":`)
  watch._check(file)

  const statMock = t.mock.method(fs, 'statSync', () => {
    throw enoent()
  })
  assert.doesNotThrow(() => watch._check(file))
  statMock.mock.restore()

  // State was cleared so a recreated file is read cleanly from offset 0.
  limits.block('a@example.com', Date.now() + H, 'test')
  fs.writeFileSync(file, `${releaseLine()}\n`)
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null)
})

test('check reassembles a split line across consecutive appends', () => {
  clearLimits()
  const file = path.join(root, 'split.jsonl')
  const line = `${releaseLine()}\n`
  const mid = Math.floor(line.length / 2)

  limits.block('a@example.com', Date.now() + H, 'test')
  fs.writeFileSync(file, line.slice(0, mid))
  watch._check(file)
  assert.ok(limits.blockOf('a@example.com'), 'incomplete line must not fire early')

  fs.appendFileSync(file, line.slice(mid))
  watch._check(file)
  assert.equal(limits.blockOf('a@example.com'), null, 'completed line must be parsed')
})

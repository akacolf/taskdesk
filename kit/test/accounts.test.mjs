// The accounts lock (lib/accounts.mjs) creates CONFIG_DIR when it does not exist yet (fresh install or
// custom TASKDESK_KIT_HOME), skips while another process holds a live lock, and clears a stale lock.
// Run: node --test test/accounts.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckaccounts-')))
const kitHome = path.join(root, 'nested', 'kit')
const lockDir = path.join(kitHome, 'accounts.lock')
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = kitHome
process.env.TASKDESK_KIT_SECRETS = 'file'
const accounts = await import('../lib/accounts.mjs')
const secrets = await import('../lib/secrets.mjs')

test('renewSaved creates missing CONFIG_DIR instead of throwing ENOENT on lock()', async () => {
  fs.rmSync(kitHome, { recursive: true, force: true })
  assert.equal(fs.existsSync(kitHome), false)

  const res = await accounts.renewSaved({
    io: {
      read: () => null,
      write: () => {},
      live: () => null,
    },
  })

  assert.deepEqual(res, [])
  assert.equal(fs.existsSync(kitHome), true)
  assert.equal(fs.existsSync(lockDir), false, 'lock is released after renewSaved')
})

test('use() creates missing CONFIG_DIR instead of throwing ENOENT on withLock()', async () => {
  fs.rmSync(kitHome, { recursive: true, force: true })
  assert.equal(fs.existsSync(kitHome), false)

  await assert.rejects(() => accounts.use('missing@example.com'), /No saved account "missing@example\.com"/)
  assert.equal(fs.existsSync(kitHome), true)
  assert.equal(fs.existsSync(lockDir), false, 'lock is released after use() throws')
})

test('renewSaved skips while a live accounts.lock directory exists', async () => {
  fs.mkdirSync(lockDir, { recursive: true })
  let readCalled = false
  try {
    const res = await accounts.renewSaved({
      io: {
        read: () => {
          readCalled = true
          return null
        },
        write: () => {},
        live: () => null,
      },
    })
    assert.deepEqual(res, [])
    assert.equal(readCalled, false)
    assert.equal(fs.existsSync(lockDir), true, 'live lock is left untouched')
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true })
  }
})

test('renewSaved clears a stale accounts.lock directory and proceeds', async () => {
  fs.mkdirSync(lockDir, { recursive: true })
  const stale = new Date(Date.now() - 5 * 60 * 1000)
  fs.utimesSync(lockDir, stale, stale)

  const res = await accounts.renewSaved({
    io: {
      read: () => null,
      write: () => {},
      live: () => null,
    },
  })

  assert.deepEqual(res, [])
  assert.equal(fs.existsSync(lockDir), false, 'stale lock is replaced and released')
})

test('use() deletes LIVE login on rollback when initial login was null', async () => {
  fs.mkdirSync(kitHome, { recursive: true })
  fs.writeFileSync(
    path.join(kitHome, 'accounts.json'),
    JSON.stringify({ active: null, accounts: [{ email: 'ada@example.com' }] }),
  )
  const store = new Map()
  const deleted = []
  store.set(
    'taskdesk-accounts/ada@example.com',
    JSON.stringify({
      claudeAiOauth: {
        accessToken: 'tok',
        expiresAt: Date.now() + 10_000, // < 60s so identify() skips network
        refreshToken: 'ref',
        refreshTokenExpiresAt: Date.now() + 3600_000,
      },
    }),
  )
  let liveReads = 0
  secrets._setKeychain((args) => {
    const cmd = args[0]
    const sIdx = args.indexOf('-s')
    const aIdx = args.indexOf('-a')
    const xIdx = args.indexOf('-X')
    const key = `${args[sIdx + 1]}/${args[aIdx + 1]}`
    if (cmd === 'find-generic-password') {
      if (args[sIdx + 1] === 'Claude Code-credentials') {
        liveReads++
        // Read #1: saveCurrent(), Read #2: useUnlocked() raw, Read #3: keychainWrite() verify, Read #4: live() check.
        if (liveReads >= 4) {
          return args.includes('-g') ? { ok: true, out: '', err: `password: 0x${Buffer.from('{}').toString('hex')}` } : { ok: true, out: '{}', err: '' }
        }
      }
      const val = store.get(key)
      if (val === undefined) return { ok: false, out: '', err: 'not found' }
      return args.includes('-g') ? { ok: true, out: '', err: `password: 0x${Buffer.from(val, 'utf8').toString('hex')}` } : { ok: true, out: val, err: '' }
    }
    if (cmd === 'add-generic-password') {
      const val = Buffer.from(args[xIdx + 1], 'hex').toString('utf8')
      store.set(key, val)
      return { ok: true, out: '', err: '' }
    }
    if (cmd === 'delete-generic-password') {
      deleted.push(key)
      const had = store.delete(key)
      return { ok: had, out: '', err: '' }
    }
    return { ok: false, out: '', err: '' }
  })
  try {
    await assert.rejects(() => accounts.use('ada@example.com'), /Switch could not be verified/)
    assert.equal(deleted.some((k) => k.startsWith('Claude Code-credentials/')), true, 'LIVE item is deleted on null rollback')
    assert.equal(fs.existsSync(lockDir), false, 'lock is released on rollback error')
  } finally {
    secrets._setKeychain(null)
  }
})

test('keychainDelete removes Claude Code-credentials file in file-store mode', () => {
  const credsPath = path.join(root, '.claude', '.credentials.json')
  secrets.keychainWrite('Claude Code-credentials', 'alice', JSON.stringify({ claudeAiOauth: { accessToken: 'x' } }))
  assert.equal(fs.existsSync(credsPath), true)
  assert.equal(secrets.keychainDelete('Claude Code-credentials', 'alice'), true)
  assert.equal(fs.existsSync(credsPath), false)
  assert.equal(secrets.keychainRead('Claude Code-credentials', 'alice'), null)
})

test.after(() => fs.rmSync(root, { recursive: true, force: true }))

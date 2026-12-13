// lib/connectors.mjs: same() compares nested config keys recursively and register() updates ~/.claude.json when nested env changes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckconnectors-')))
const kitHome = path.join(root, 'kit-home-new')
const fakeBin = path.join(root, 'bin')
fs.mkdirSync(fakeBin, { recursive: true })
fs.writeFileSync(
  path.join(fakeBin, 'claude'),
  `#!${process.execPath}
const fs = require('fs'), f = process.env.HOME + '/.claude.json', a = process.argv.slice(2)
fs.appendFileSync(process.env.HOME + '/claude-calls.log', a.join(' ') + '\\n')
const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
j.mcpServers ??= {}
if (a[0] === 'mcp' && a[1] === 'add-json') j.mcpServers[a[2]] = JSON.parse(a[3])
if (a[0] === 'mcp' && a[1] === 'remove') delete j.mcpServers[a[2]]
fs.writeFileSync(f, JSON.stringify(j))
`,
  { mode: 0o755 },
)

const prevEnv = { HOME: process.env.HOME, TASKDESK_KIT_HOME: process.env.TASKDESK_KIT_HOME, PATH: process.env.PATH }
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = kitHome
process.env.PATH = `${fakeBin}:${process.env.PATH ?? ''}`

const { register, same } = await import('../lib/connectors.mjs')
const { BIN, NODE } = await import('../lib/util.mjs')

after(() => {
  for (const [k, v] of Object.entries(prevEnv)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  fs.rmSync(root, { recursive: true, force: true })
})

test('same() detects differences in nested env and headers', () => {
  const a = { type: 'stdio', command: NODE, args: [BIN, 'run', 'demo'], env: { TASKDESK_KIT_HOME: '/old/kit' } }
  const b = { type: 'stdio', command: NODE, args: [BIN, 'run', 'demo'], env: { TASKDESK_KIT_HOME: '/new/kit' } }
  assert.equal(same(a, b), false)

  const h1 = { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer a' } }
  const h2 = { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer b' } }
  assert.equal(same(h1, h2), false)
})

test('same() treats identical nested configs with different key order as equal', () => {
  const a = {
    type: 'stdio',
    command: NODE,
    args: [BIN, 'run', 'demo'],
    env: { TASKDESK_KIT_HOME: '/kit', FOO: '1', NESTED: { z: 2, a: 1 } },
  }
  const b = {
    env: { NESTED: { a: 1, z: 2 }, FOO: '1', TASKDESK_KIT_HOME: '/kit' },
    args: [BIN, 'run', 'demo'],
    command: NODE,
    type: 'stdio',
  }
  assert.equal(same(a, b), true)
  assert.equal(same(null, {}), false)
  assert.equal(same([1, 2], [2, 1]), false)
  assert.equal(same([{ b: 2, a: 1 }], [{ a: 1, b: 2 }]), true)
})

test('register() updates ~/.claude.json when nested env.TASKDESK_KIT_HOME changes', () => {
  const claudeJson = path.join(root, '.claude.json')
  const callLog = path.join(root, 'claude-calls.log')
  const oldKitHome = path.join(root, 'kit-home-old')

  fs.writeFileSync(
    claudeJson,
    JSON.stringify({
      mcpServers: {
        demo: {
          type: 'stdio',
          command: NODE,
          args: [BIN, 'run', 'demo'],
          env: { TASKDESK_KIT_HOME: oldKitHome },
        },
      },
    }),
  )

  const updated = register('demo', { type: 'stdio', command: 'echo', args: ['ok'] })
  assert.equal(updated, true)

  const afterRegister = JSON.parse(fs.readFileSync(claudeJson, 'utf8'))
  assert.deepEqual(afterRegister.mcpServers.demo, {
    type: 'stdio',
    command: NODE,
    args: [BIN, 'run', 'demo'],
    env: { TASKDESK_KIT_HOME: kitHome },
  })

  // Calling register() again with identical config (even with different key order) is a no-op.
  fs.rmSync(callLog, { force: true })
  fs.writeFileSync(
    claudeJson,
    JSON.stringify({
      mcpServers: {
        demo: {
          env: { TASKDESK_KIT_HOME: kitHome },
          args: [BIN, 'run', 'demo'],
          command: NODE,
          type: 'stdio',
        },
      },
    }),
  )
  assert.equal(register('demo', { type: 'stdio', command: 'echo', args: ['ok'] }), false)
  assert.equal(fs.existsSync(callLog), false)
})

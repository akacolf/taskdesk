import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { client } from '../lib/login.mjs'

test('client fails fast on early child exit instead of hanging 120s', async () => {
  const mcp = client('google', () => spawn(process.execPath, ['-e', 'process.exit(1)'], { stdio: ['pipe', 'pipe', 'ignore'] }))
  const t0 = Date.now()
  await assert.rejects(() => mcp.start(), /google: exited early/)
  assert.ok(Date.now() - t0 < 2000, 'should fail fast instead of waiting 120s')
  // Subsequent calls on the dead client also reject immediately.
  await assert.rejects(() => mcp.tool('list_calendars', {}), /google: exited early/)
})

test('client handles spawn error without crashing', async () => {
  const mcp = client('google', () => spawn('/nonexistent/taskdesk-no-such-bin', [], { stdio: ['pipe', 'pipe', 'ignore'] }))
  await assert.rejects(() => mcp.start(), /google: could not start/)
})

// Drive my screen (lib/screenhold.mjs): which calls a hold lets through, when it is live, whose input counts, and the
// cua-background hook in a hold. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { check } from '../hooks/cua-background.mjs'
import { HOLD_IDLE_MS, INPUT_GRACE_MS, WATCH_MS, holdBlocked, holdFile, holdRefusal, personInput, readHold, sensitiveTarget } from '../lib/screenhold.mjs'

const now = 1_000_000_000
const live = { since: now - 60_000, until: now + 60_000, paused: null, lastCallAt: now - 1000, watchAt: now - 500 }

test('a live hold lets calls through; paused, over, idle or unwatched ones do not', () => {
  assert.equal(holdBlocked(live, now), null)
  assert.equal(holdBlocked(null, now), 'none')
  assert.equal(holdBlocked({ ...live, paused: now - 10 }, now), 'paused')
  assert.equal(holdBlocked({ ...live, until: now }, now), 'time')
  assert.equal(holdBlocked({ ...live, lastCallAt: now - HOLD_IDLE_MS - 1, since: now - HOLD_IDLE_MS - 1 }, now), 'idle')
  assert.equal(holdBlocked({ ...live, watchAt: now - WATCH_MS - 1 }, now), 'unwatched', 'no desktop app reporting: nobody could take over')
  assert.equal(holdBlocked({ ...live, watchAt: undefined }, now), 'unwatched')
})

test('password, sign-in, payment and settings windows stay refused, also inside run_steps and run_script', () => {
  assert.equal(sensitiveTarget('click', { bundle_id: 'com.apple.systempreferences', delivery_mode: 'foreground' }), 'com.apple.systempreferences')
  assert.ok(sensitiveTarget('bring_to_front', { app_name: '1Password' }))
  assert.ok(sensitiveTarget('click', { target: { kind: 'window', title: 'Checkout – Example Shop' } }))
  assert.ok(sensitiveTarget('type_text', { window_title: 'User Account Control', scope: 'desktop' }))
  assert.ok(sensitiveTarget('click', { process_name: 'consent.exe' }))
  assert.ok(sensitiveTarget('run_steps', { steps: [{ tool: 'click', args: { x: 1 } }, { tool: 'bring_to_front', args: { bundle_id: 'com.apple.keychainaccess' } }] }))
  assert.ok(sensitiveTarget('run_script', { script: 'x', steps: '{"bundle_id": "com.1password.1password"}' }))
  assert.ok(sensitiveTarget('click', { app: 'Settings' }), 'the Windows Settings app by its name')
  // Ordinary targets and typed text pass: the text may well say "password".
  assert.equal(sensitiveTarget('type_text', { text: 'my password is in the vault', scope: 'desktop' }), null)
  assert.equal(sensitiveTarget('click', { bundle_id: 'com.apple.TextEdit', delivery_mode: 'foreground' }), null)
  assert.equal(sensitiveTarget('click', { x: 10, y: 20, scope: 'desktop' }), null)
  assert.equal(sensitiveTarget('click', undefined), null)
})

test("input counts as the person's only outside the agent's calls and their grace", () => {
  assert.equal(personInput({ at: now, busy: 1, lastEnd: 0 }), false, 'while a call runs: may be the call')
  assert.equal(personInput({ at: now, lastEnd: now - INPUT_GRACE_MS + 10 }), false, 'right after a call: may be its click')
  assert.equal(personInput({ at: now, lastEnd: now - INPUT_GRACE_MS - 10 }), true)
  assert.equal(personInput({ at: now, since: now - 100 }), false, 'right after the hold started')
  assert.equal(personInput({ at: NaN }), false)
})

test('the refusals say what to do', () => {
  assert.match(holdRefusal('paused', 'Ann'), /Ann took over/)
  assert.match(holdRefusal('sensitive', 'Ann'), /password, sign-in, payment or system settings/)
  assert.match(holdRefusal('unwatched', 'Ann'), /desktop app/)
  assert.match(holdRefusal('time', 'Ann'), /time ran out/)
})

test('the hook: a live hold of its own task lets foreground calls through, nothing else changes', () => {
  const call = { tool_name: 'mcp__cua-driver__click', tool_input: { x: 1, y: 2, scope: 'desktop' } }
  const env = { task: true, mac: true, now }
  assert.match(check(call, { ...env, hold: null }), /desktop/, 'no hold: the background rule')
  assert.equal(check(call, { ...env, hold: live }), null)
  assert.deepEqual(check(call, { ...env, hold: { ...live, paused: now } }), { hold: 'paused' })
  assert.deepEqual(check(call, { ...env, hold: { ...live, watchAt: 0 } }), { hold: 'unwatched' })
  assert.deepEqual(check({ tool_name: 'mcp__cua-driver__bring_to_front', tool_input: { bundle_id: 'com.apple.systempreferences' } }, { ...env, hold: live }), { hold: 'sensitive' })
  assert.match(check(call, { task: false, mac: true, hold: live, now }), /desktop/, 'outside a Taskdesk task: no hold applies')
  assert.equal(check({ tool_name: 'mcp__cua-driver__get_window_state', tool_input: { pid: 1 } }, { ...env, hold: null }), null)
})

test('the hold file: read per task, anything broken is no hold', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-hold-'))
  const file = holdFile({ TASKDESK_DATA: dir })
  assert.equal(file, path.join(dir, 'screen-hold.json'))
  assert.equal(readHold('abcd1234', file), null)
  fs.writeFileSync(file, JSON.stringify({ holds: { abcd1234: live, bad: { since: 'x' } } }))
  assert.deepEqual(readHold('abcd1234', file), live)
  assert.equal(readHold('bad', file), null)
  assert.equal(readHold('ffff0000', file), null)
  assert.equal(readHold(undefined, file), null)
  fs.writeFileSync(file, '{')
  assert.equal(readHold('abcd1234', file), null)
})

// kit/hooks/engine-guard.mjs: the hook Codex runs before a tool call (server/codexhooks.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { guard } from '../hooks/engine-guard.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, '..', 'hooks', 'engine-guard.mjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-engine-guard-'))
const deny = path.join(tmp, 'deny.sh')
fs.writeFileSync(deny, '#!/bin/bash\ngrep -q "rm -rf" && { echo "no rm -rf here" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
const hooks = [{ matcher: 'Bash', command: deny, timeoutMs: 10_000, source: 'test' }]

test('a Bot below level 2 may not merge, below 3 may not deploy; without a level nothing is refused for it', async () => {
  const merge = { tool_name: 'Bash', tool_input: { command: 'gh pr merge 12 --squash' }, cwd: tmp }
  assert.match(await guard(merge, { level: '1', hooks: [] }), /level 1: merging needs level 2/)
  assert.equal(await guard(merge, { level: '', hooks: [] }), null)
  const deploy = { tool_name: 'Bash', tool_input: { command: 'npx wrangler deploy' }, cwd: tmp }
  assert.match(await guard(deploy, { level: '2', hooks: [] }) ?? '', /level 2/)
})

test('the matching PreToolUse hooks run: a refusal comes back with its reason, other tools and calls pass', async () => {
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'rm -rf build' }, cwd: tmp }, { hooks }), 'no rm -rf here')
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }, { hooks }), null)
  assert.equal(await guard({ tool_name: 'Edit', tool_input: { file_path: 'rm -rf' }, cwd: tmp }, { hooks }), null)
  // A settings file that lists engine-guard itself never makes it run in a loop.
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }, { hooks: [{ command: `node ${script}`, timeoutMs: 5000, source: 'x' }] }), null)
})

test('as a hook: exit 2 with the reason on stderr, exit 0 otherwise and on input that is not JSON', () => {
  const run = (input, args = []) => spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', env: { ...process.env, HOME: tmp } })
  const r = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 3' }, cwd: tmp }), ['--level', '0'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /merging needs level 2/)
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }), ['--level', '0']).status, 0)
  assert.equal(run('not json').status, 0)
  // The person's own settings: a PreToolUse hook in ~/.claude/settings.json refuses through engine-guard too.
  fs.mkdirSync(path.join(tmp, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(tmp, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: deny }] }] } }))
  const h = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -rf /x' }, cwd: tmp }))
  assert.equal(h.status, 2)
  assert.match(h.stderr, /no rm -rf here/)
})

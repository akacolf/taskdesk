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

test('a hook on Edit|Write runs for each file of a Codex apply_patch, as the Edit or Write it stands for', async () => {
  const noEnv = path.join(tmp, 'no-env.sh')
  fs.writeFileSync(noEnv, '#!/bin/bash\ninput=$(cat)\necho "$input" | grep -q \'"file_path":"[^"]*secret.env"\' && { echo "secret.env stays as it is" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
  const edits = [{ matcher: 'Edit|Write', command: noEnv, timeoutMs: 10_000, source: 'test' }]
  const patch = (...lines) => ({ tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }, cwd: tmp })
  assert.equal(await guard(patch('*** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Add File: config/secret.env', '+A=1'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y', '*** Delete File: config/secret.env'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y'), { hooks: edits }), null)
  // Codex trims spaces before a header (outside an update), so an indented header is still a file of the patch.
  assert.equal(await guard(patch('  *** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Delete File: src/a.ts', '  *** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  // Inside an update a line that starts with a space is kept text, not a header.
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '   *** Update File: config/secret.env', '-x', '+y'), { hooks: edits }), null)
  // A hook that reads the new text (a secret scan) gets what the patch writes, as it does for Edit and Write.
  const scan = path.join(tmp, 'scan.sh')
  fs.writeFileSync(scan, '#!/bin/bash\ngrep -q "AKIA1234" && { echo "a key in the new text" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
  const scanning = [{ matcher: 'Edit|Write', command: scan, timeoutMs: 10_000, source: 'test' }]
  assert.equal(await guard(patch('*** Add File: src/k.ts', '+const k = "AKIA1234"'), { hooks: scanning }), 'a key in the new text')
  assert.equal(await guard(patch('*** Update File: src/k.ts', '@@', ' const a = 1', '-const k = 0', '+const k = "AKIA1234"'), { hooks: scanning }), 'a key in the new text')
  // A hook that matches apply_patch itself runs once, for the whole patch.
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y'), { hooks: [{ matcher: 'apply_patch', command: deny, timeoutMs: 10_000, source: 'test' }] }), null)
})

test('a connector call through connectors.call_tool is checked as that tool too', async () => {
  const via = (tool, args) => ({ tool_name: 'mcp__connectors__call_tool', tool_input: { server: 'github', tool, arguments: args }, cwd: tmp })
  const merge = via('merge_pull_request', { owner: 'o', repo: 'r', pullNumber: 3 })
  assert.match((await guard(merge, { level: '1', hooks: [] })) ?? '', /level 1: merging needs level 2/)
  assert.equal(await guard(merge, { level: '2', hooks: [] }), null)
  // A hook for the target's name sees the target's own input.
  const hook = { matcher: 'mcp__github__create_issue', command: `grep -q '"tool_input":{"title":"secret"}' && { echo "no secrets" >&2; exit 2; }; exit 0`, timeoutMs: 10_000, source: 'test' }
  assert.equal(await guard(via('create_issue', { title: 'secret' }), { hooks: [hook] }), 'no secrets')
  assert.equal(await guard(via('create_issue', { title: 'ok' }), { hooks: [hook] }), null)
  assert.equal(await guard(via('list_issues', { title: 'secret' }), { hooks: [hook] }), null)
  // Without a tool it only lists the connector's tools.
  assert.equal(await guard({ tool_name: 'mcp__connectors__call_tool', tool_input: { server: 'github' }, cwd: tmp }, { level: '1', hooks: [hook] }), null)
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

test('--post: the matching PostToolUse hooks run after a call, and what they say goes to the agent with exit 2', async () => {
  const { after } = await import('../hooks/engine-guard.mjs')
  const seen = path.join(tmp, 'post-seen.json')
  const post = [
    { matcher: 'Edit|Write', command: `cat > '${seen}'; echo "lint: unused import" >&2; exit 2`, timeoutMs: 10_000, source: 'test' },
    { matcher: 'Edit', command: `echo '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"formatted"}}'`, timeoutMs: 10_000, source: 'test' },
    { matcher: 'Bash', command: 'echo never >&2; exit 2', timeoutMs: 10_000, source: 'test' },
    { matcher: '*', command: 'exit 1', timeoutMs: 10_000, source: 'test' },
  ]
  const call = { session_id: 's1', tool_name: 'Edit', tool_input: { file_path: 'a.ts' }, tool_response: { success: true }, cwd: tmp }
  assert.equal(await after(call, { hooks: post }), 'lint: unused import\nformatted')
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), { session_id: 's1', cwd: tmp, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.ts' }, tool_response: { success: true } })
  assert.equal(await after({ ...call, tool_name: 'Read' }, { hooks: post }), null)
  // A settings file that lists engine-guard itself never makes it run in a loop.
  assert.equal(await after(call, { hooks: [{ matcher: '*', command: `node ${script} --post`, timeoutMs: 5000, source: 'x' }] }), null)
})

test('--post: a hook on Edit|Write runs after a Codex apply_patch for each file that is still there', async () => {
  const { after } = await import('../hooks/engine-guard.mjs')
  const log = path.join(tmp, 'post-files.log')
  fs.rmSync(log, { force: true })
  const fmt = [{ matcher: 'Edit|Write', command: `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);require("fs").appendFileSync(${JSON.stringify(log)},j.tool_name+" "+require("path").basename(j.tool_input.file_path)+"\\n")})'`, timeoutMs: 10_000, source: 'test' }]
  const patch = (...lines) => ({ tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }, tool_response: 'ok', cwd: tmp })
  const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').sort() : [])
  assert.equal(await after(patch('*** Update File: src/a.ts', '@@', '-x', '+y', '*** Add File: src/b.ts', '+z'), { hooks: fmt }), null)
  assert.deepEqual(ran(), ['Edit a.ts', 'Write b.ts'])
  // A deleted file and a move's old path are gone: no hook runs on them; the move's new path is a Write.
  fs.rmSync(log, { force: true })
  await after(patch('*** Delete File: src/old.ts', '*** Update File: src/c.ts', '*** Move to: src/d.ts', '@@', '-x', '+y'), { hooks: fmt })
  assert.deepEqual(ran(), ['Write d.ts'])
  // What a hook says after an edit reaches the agent; a hook on apply_patch itself runs once for the whole patch.
  const lint = [{ matcher: 'Edit', command: 'echo "lint: unused import" >&2; exit 2', timeoutMs: 10_000, source: 'test' }]
  assert.equal(await after(patch('*** Update File: src/a.ts', '@@', '-x', '+y'), { hooks: lint }), 'lint: unused import')
  const once = [{ matcher: 'apply_patch', command: 'echo once >&2; exit 2', timeoutMs: 10_000, source: 'test' }]
  assert.equal(await after(patch('*** Update File: src/a.ts', '@@', '-x', '+y', '*** Add File: src/b.ts', '+z'), { hooks: once }), 'once')
})

test('--post as a hook: the person\'s PostToolUse hooks from their settings, exit 2 with the text, exit 0 when silent', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'home-'))
  fs.mkdirSync(path.join(home, '.claude'))
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'echo pre-only >&2; exit 2' }] }],
    PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'echo "run the tests again" >&2; exit 2' }] }],
  } }))
  const run = (call) => spawnSync(process.execPath, [script, '--post'], { input: JSON.stringify({ ...call, cwd: home }), encoding: 'utf8', env: { ...process.env, HOME: home } })
  const r = run({ tool_name: 'Write', tool_input: { file_path: 'x' }, tool_response: 'ok' })
  assert.equal(r.status, 2)
  assert.equal(r.stderr.trim(), 'run the tests again')
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 0)
})

#!/usr/bin/env node
// taskdesk engine-guard: the PreToolUse checks of a Claude Code session, as one hook for engines that run hooks but not
// Claude Code's settings (Codex: runner.ts gives each Codex turn this hook in its `hooks.PreToolUse` config). It gets
// the call as JSON on stdin (Codex sends Claude Code's shape: tool_name Bash, tool_input.command, cwd, session_id) and
//   - refuses what the Bot's level does not allow (`--level <n>`, merge-needs-green's levelBlock: below 2 no merge,
//     below 3 no deploy), also without the team profile;
//   - runs every matching PreToolUse command hook of the person's and the project's Claude Code settings
//     (kit/lib/pretool.mjs, the same list and rules as the agent loop), so private-scan, pinned-installs,
//     no-ai-attribution and merge-needs-green refuse the same calls they refuse in a Claude Code session.
// A refusal exits 2 with the reason on stderr (the engine shows it to the agent); anything else exits 0. A hook that
// rewrites its call (updatedInput) cannot do that here: the call runs as the agent wrote it. It runs as whoever runs
// the engine (on a shared server the task's owner), so the hooks are the person's own.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { levelBlock } from './merge-needs-green.mjs'
import { matches, preToolHooks, runHook } from '../lib/pretool.mjs'

/** The check itself (tested): why the call is refused, or null. */
export async function guard(call, { level = '', hooks, env = process.env } = {}) {
  const tool = String(call?.tool_name ?? '')
  const input = call?.tool_input && typeof call.tool_input === 'object' ? call.tool_input : {}
  const cwd = typeof call?.cwd === 'string' && call.cwd ? call.cwd : process.cwd()
  const lvl = levelBlock({ tool_name: tool, tool_input: input, cwd }, level)
  if (lvl) return `Blocked by taskdesk (merge-needs-green): ${lvl}`
  for (const h of hooks ?? preToolHooks(cwd)) {
    if (!matches(h.matcher, tool)) continue
    // Never this hook again (a settings file that lists it would run it in a loop).
    if (/engine-guard\.mjs/.test(h.command)) continue
    const answer = await runHook(h, { session_id: call?.session_id ?? '', cwd, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }, { cwd, env })
    if (answer?.block) return answer.block
  }
  return null
}

const main = async () => {
  const i = process.argv.indexOf('--level')
  const level = i > 0 ? (process.argv[i + 1] ?? '') : ''
  let raw = ''
  for await (const d of process.stdin) raw += d
  let call
  try {
    call = JSON.parse(raw)
  } catch {
    process.exit(0)
  }
  const why = await guard(call, { level })
  if (why) {
    process.stderr.write(`${why}\n`)
    process.exit(2)
  }
  process.exit(0)
}

const self = () => {
  try {
    return fs.realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}
if (self()) main().catch(() => process.exit(0))

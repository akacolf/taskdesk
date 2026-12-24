#!/usr/bin/env node
// taskdesk chat-context: the SessionStart hook (source "compact") of a chat task's Codex (runner.ts codexHooks). After
// Codex compacted the chat's conversation it asks the service for the chat's context (the open threads and the last two
// days, chatlog.ts chatContext) and hands it back as additionalContext, like Claude Code's SessionStart hook (chatHooks).
// `node chat-context.mjs <url>`: the task's own endpoint on 127.0.0.1, with the task's token from TASKDESK_MCP_TOKEN
// when the service wants one. Never fails the session: no answer means no context.
const url = process.argv[2]
for await (const _ of process.stdin) void _
try {
  const headers = { 'x-taskdesk': '1', 'content-type': 'application/json' }
  if (process.env.TASKDESK_MCP_TOKEN) headers['x-taskdesk-token'] = process.env.TASKDESK_MCP_TOKEN
  const r = await fetch(url, { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(20_000) })
  const j = r.ok ? await r.json() : null
  if (typeof j?.context === 'string' && j.context) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: j.context } }))
} catch {}

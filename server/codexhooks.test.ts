import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexHooks, HOOK_TRUST_FLAG, withHookTrust } from './codexhooks.ts';

test('codexHooks: one engine-guard hook for every tool, quoted, with the Bot level when there is one', () => {
  const h = codexHooks('/usr/bin/node', '/opt/taskdesk/kit', 1);
  assert.equal(h.PreToolUse.length, 1);
  assert.equal(h.PreToolUse[0].matcher, '*');
  assert.equal(h.PreToolUse[0].hooks[0].command, `'/usr/bin/node' '/opt/taskdesk/kit/hooks/engine-guard.mjs' --level 1`);
  assert.equal(codexHooks('/n', "/a b/it's", null).PreToolUse[0].hooks[0].command, `'/n' '/a b/it'\\''s/hooks/engine-guard.mjs'`);
});

test('codexHooks: engine-guard --post after every tool call, without the Bot level', () => {
  const h = codexHooks('/usr/bin/node', '/opt/taskdesk/kit', 1);
  assert.equal(h.PostToolUse.length, 1);
  assert.equal(h.PostToolUse[0].matcher, '*');
  assert.equal(h.PostToolUse[0].hooks[0].command, `'/usr/bin/node' '/opt/taskdesk/kit/hooks/engine-guard.mjs' --post`);
  assert.equal(h.PostToolUse[0].hooks[0].timeout, 600);
});

test('withHookTrust: the flag right after exec, once; off or without exec unchanged', () => {
  assert.deepEqual(withHookTrust(['exec', '--experimental-json', 'resume', 't1'], true), ['exec', HOOK_TRUST_FLAG, '--experimental-json', 'resume', 't1']);
  assert.deepEqual(withHookTrust(['exec', HOOK_TRUST_FLAG], true), ['exec', HOOK_TRUST_FLAG]);
  assert.deepEqual(withHookTrust(['exec', 'x'], false), ['exec', 'x']);
  assert.deepEqual(withHookTrust(['app-server'], true), ['app-server']);
});

test('codexHooks: a chat task also gets the SessionStart hook for "compact" with its context address', () => {
  const h = codexHooks('/usr/bin/node', '/opt/taskdesk/kit', null, 'http://127.0.0.1:5270/mcp/t1/.chat-context');
  assert.equal(h.SessionStart?.length, 1);
  assert.equal(h.SessionStart![0].matcher, 'compact');
  assert.equal(h.SessionStart![0].hooks[0].command, `'/usr/bin/node' '/opt/taskdesk/kit/hooks/chat-context.mjs' 'http://127.0.0.1:5270/mcp/t1/.chat-context'`);
  assert.equal(codexHooks('/n', '/k', null).SessionStart, undefined);
});

test('chat-context hook: fetches the context with the task token and answers as SessionStart additionalContext; no answer, no output', async () => {
  const http = await import('node:http');
  const { spawn } = await import('node:child_process');
  const path = await import('node:path');
  const seen: Record<string, unknown>[] = [];
  const srv = http.createServer((q, r) => {
    seen.push({ url: q.url, method: q.method, token: q.headers['x-taskdesk-token'], marker: q.headers['x-taskdesk'] });
    q.resume();
    if (q.url === '/mcp/t1/.chat-context') r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ context: 'Open threads: X' }));
    else r.writeHead(404).end('{}');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = (srv.address() as { port: number }).port;
  const hook = path.join(import.meta.dirname, '..', 'kit', 'hooks', 'chat-context.mjs');
  const run = (url: string) =>
    new Promise<string>((ok) => {
      const c = spawn(process.execPath, [hook, url], { env: { PATH: process.env.PATH!, TASKDESK_MCP_TOKEN: 'tok' } });
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.on('close', () => ok(out));
      c.stdin.end('{"hook_event_name":"SessionStart","source":"compact"}');
    });
  try {
    const out = await run(`http://127.0.0.1:${port}/mcp/t1/.chat-context`);
    assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Open threads: X' } });
    assert.deepEqual(seen[0], { url: '/mcp/t1/.chat-context', method: 'POST', token: 'tok', marker: '1' });
    assert.equal(await run(`http://127.0.0.1:${port}/mcp/t2/.chat-context`), '');
  } finally {
    srv.close();
  }
});

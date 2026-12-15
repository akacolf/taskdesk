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

test('withHookTrust: the flag right after exec, once; off or without exec unchanged', () => {
  assert.deepEqual(withHookTrust(['exec', '--experimental-json', 'resume', 't1'], true), ['exec', HOOK_TRUST_FLAG, '--experimental-json', 'resume', 't1']);
  assert.deepEqual(withHookTrust(['exec', HOOK_TRUST_FLAG], true), ['exec', HOOK_TRUST_FLAG]);
  assert.deepEqual(withHookTrust(['exec', 'x'], false), ['exec', 'x']);
  assert.deepEqual(withHookTrust(['app-server'], true), ['app-server']);
});

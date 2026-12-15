// The phone apps follow a provider's sign-in (routes/accounts.ts, providersignin.ts): only a sign-in POST …/login started
// answers, only to whoever started it, never to an agent; a code for any other id types nothing anywhere and starts
// no new sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-provsignin-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { runningTerminals } = await import('./terminal.ts');

test('an agent never reads or answers a sign-in', async () => {
  const agent = { ...LOCAL_CTX, via: 't1' };
  assert.equal((await callApi(agent, 'GET', '/api/providers/codex/login/abc')).status, 403);
  assert.equal((await callApi(agent, 'POST', '/api/providers/codex/login/abc/code', { code: 'x' })).status, 403);
});

test('a sign-in this route did not start is not found, and a code for it starts nothing', async () => {
  const before = runningTerminals().length;
  const read = await callApi(LOCAL_CTX, 'GET', '/api/providers/codex/login/abc');
  assert.equal(read.status, 404);
  assert.deepEqual(read.body, { error: 'No such sign-in.' });
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/providers/codex/login/abc/code', { code: 'x' })).status, 404);
  assert.equal(runningTerminals().length, before);
});

test('adding a subscription stores its email separately and ignores custom display names', async () => {
  const post = (email: string) => callApi(LOCAL_CTX, 'POST', '/api/providers', { kind: 'antigravity', name: 'Nickname', email });
  assert.equal((await post('bad')).status, 400);
  const added = await post('one@example.org');
  assert.equal(added.status, 200);
  const account = added.body as { id: string; email: string; name: string };
  assert.equal(account.email, 'one@example.org');
  assert.notEqual(account.name, 'Nickname');
  const second = await post('two@example.org');
  assert.equal(second.status, 200);
  assert.notEqual((second.body as typeof account).id, account.id);
  const first = await callApi(LOCAL_CTX, 'GET', '/api/providers/' + account.id + '/status');
  assert.equal((first.body as typeof account).email, account.email);
});

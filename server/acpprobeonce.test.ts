// A status check of an ACP agent starts it once (acpprobe.ts probe): checks that come in while a probe is on its way
// (the web asks for the providers and the setup at once) wait for it instead of starting the agent again.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpprobe-once-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_MODE;
// The agent writes a line each time it starts and answers nothing, so every probe ends as "no answer".
const starts = path.join(dir, 'starts.log');
const bin = path.join(dir, 'fake-agent');
fs.writeFileSync(bin, `#!/bin/bash\necho start >> '${starts}'\nsleep 1\n`, { mode: 0o755 });
process.env.TASKDESK_ACP_OPENCODE_BIN = bin;

const { probe, forgetProbe } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const spec = { ...agentSpec('opencode')!, status: undefined };
const started = () => (fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n').length : 0);

test('checks at the same time start the agent once and get the same answer', async () => {
  const [a, b, c] = await Promise.all([probe(spec, null, 5_000), probe(spec, null, 5_000), probe(spec, null, 5_000)]);
  assert.equal(started(), 1);
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  // Kept afterwards as before: no new start within the 10 minutes.
  await probe(spec, null, 5_000);
  assert.equal(started(), 1);
});

test('a sign-in while a probe is on its way: the next check starts a fresh one', async () => {
  forgetProbe('opencode');
  const before = started();
  const first = probe(spec, null, 5_000);
  forgetProbe('opencode');
  const second = probe(spec, null, 5_000);
  await Promise.all([first, second]);
  assert.equal(started(), before + 2);
});

test('a slow pre-sign-in probe finishing after forgetProbe() does not poison the cache', async () => {
  const slowFailBin = path.join(dir, 'slow-fail-agent');
  fs.writeFileSync(slowFailBin, `#!/bin/bash\necho start >> '${starts}'\nsleep 0.25\nexit 1\n`, { mode: 0o755 });
  const fastOkBin = path.join(dir, 'fast-ok-agent');
  fs.writeFileSync(
    fastOkBin,
    `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
fs.appendFileSync(${JSON.stringify(starts)}, 'start\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1 } }) + '\\n');
  else if (m.method === 'session/new') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } }) + '\\n');
  else if (m.method === 'session/close') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} }) + '\\n');
    process.exit(0);
  }
});
`,
    { mode: 0o755 },
  );

  try {
    // Case 1: slow pre-sign-in failure resolves after a fast post-sign-in success.
    forgetProbe('opencode');
    process.env.TASKDESK_ACP_OPENCODE_BIN = slowFailBin;
    const stale = probe(spec, null, 5_000);
    forgetProbe('opencode');
    process.env.TASKDESK_ACP_OPENCODE_BIN = fastOkBin;
    const fresh = await probe(spec, null, 5_000);
    assert.equal(fresh.ok, true);
    const staleResult = await stale;
    assert.equal(staleResult.ok, false);
    const cached = await probe(spec, null, 5_000);
    assert.equal(cached.ok, true, 'stale pre-sign-in failure must not overwrite newer cached success');

    // Case 2: slow pre-sign-in failure resolves after forgetProbe() with no newer probe yet started.
    forgetProbe('opencode');
    process.env.TASKDESK_ACP_OPENCODE_BIN = slowFailBin;
    const onlyStale = probe(spec, null, 5_000);
    forgetProbe('opencode');
    await onlyStale;
    process.env.TASKDESK_ACP_OPENCODE_BIN = fastOkBin;
    const afterForget = await probe(spec, null, 5_000);
    assert.equal(afterForget.ok, true, 'forgotten probe must not populate cache and block the next check');
  } finally {
    process.env.TASKDESK_ACP_OPENCODE_BIN = bin;
  }
});

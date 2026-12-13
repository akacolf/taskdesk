import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macagent-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MAC_GUARD_FILE = path.join(dir, 'mac-guard.json');
process.env.TASKDESK_MAC_CHANNEL = 'off';

const { onProc, _procs } = await import('./macagent.ts');

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('onProc cleans up proc and sends exit when spawn fails asynchronously', async () => {
  const prevShell = process.env.SHELL;
  process.env.SHELL = path.join(dir, 'no-such-shell');
  const id = 'spawn-err-1';
  const messages: Record<string, unknown>[] = [];
  let resolveExit!: (msg: Record<string, unknown>) => void;
  const exited = new Promise<Record<string, unknown>>((resolve) => {
    resolveExit = resolve;
  });

  try {
    onProc(id, { t: 'spawn', script: 'echo hi', cwd: dir }, (m) => {
      const msg = m as Record<string, unknown>;
      messages.push(msg);
      if (msg.t === 'exit') resolveExit(msg);
    });

    const exit = await exited;
    assert.equal(exit.t, 'exit');
    assert.equal(exit.id, id);
    assert.equal(exit.code, null);
    assert.equal(exit.signal, null);
    assert.equal(typeof exit.error, 'string');
    assert.match(exit.error as string, /ENOENT/);
    assert.equal(_procs.has(id), false);
    assert.equal(messages.filter((m) => m.t === 'exit').length, 1);
  } finally {
    if (prevShell === undefined) delete process.env.SHELL;
    else process.env.SHELL = prevShell;
  }
});

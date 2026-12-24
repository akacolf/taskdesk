// The broker and the launcher together: the SDK's argv, stdin, stdout, stderr and exit code pass through the turn's
// socket to the process `start` makes (on another place: SSH or the computer channel), and only this turn's token works.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openCodexBroker } from './codexbroker.ts';
import { until } from './testuntil.ts';

const LAUNCH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codexlaunch.ts');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'td-cxb-'));

function launch(env: Record<string, string>, args: string[], input: string) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const c = spawn(process.execPath, ['--no-warnings', LAUNCH, ...args], { env: { PATH: process.env.PATH!, ...env } });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('close', (code) => resolve({ code, out, err }));
    c.stdin.end(input);
  });
}

test('argv, stdin, stdout, stderr and the exit code pass through', async (t) => {
  const seen: string[][] = [];
  const b = await openCodexBroker(tmp(), (argv) => {
    seen.push(argv);
    return spawn('sh', ['-c', 'cat; echo "warn: $1" >&2; exit 3', 'sh', argv[1]]);
  });
  t.after(b.close);
  assert.equal(fs.statSync(b.path).mode & 0o777, 0o600);
  const r = await launch({ TASKDESK_CODEX_LAUNCH: b.path, TASKDESK_CODEX_LAUNCH_TOKEN: b.token }, ['exec', 'it is "quoted"; $(not run)'], '{"line":1}\n'.repeat(2000));
  assert.deepEqual(seen, [['exec', 'it is "quoted"; $(not run)']]);
  assert.equal(r.out, '{"line":1}\n'.repeat(2000));
  assert.equal(r.err, 'warn: it is "quoted"; $(not run)\n');
  assert.equal(r.code, 3);
});

test('a wrong token starts nothing', async (t) => {
  let started = 0;
  const b = await openCodexBroker(tmp(), () => {
    started++;
    return spawn('true');
  });
  t.after(b.close);
  const r = await launch({ TASKDESK_CODEX_LAUNCH: b.path, TASKDESK_CODEX_LAUNCH_TOKEN: 'x'.repeat(b.token.length) }, ['exec'], '');
  assert.notEqual(r.code, 0);
  assert.equal(started, 0);
  // A raw client that sends nothing useful is dropped too.
  await new Promise<void>((resolve) => {
    const c = net.connect(b.path, () => c.write('not json\n'));
    c.on('close', () => resolve());
  });
  assert.equal(started, 0);
});

test('a stopped launcher ends the process there', async (t) => {
  let child: ReturnType<typeof spawn> | null = null;
  const b = await openCodexBroker(tmp(), () => (child = spawn('sleep', ['30'])));
  t.after(b.close);
  const c = spawn(process.execPath, ['--no-warnings', LAUNCH, 'exec'], { env: { PATH: process.env.PATH!, TASKDESK_CODEX_LAUNCH: b.path, TASKDESK_CODEX_LAUNCH_TOKEN: b.token } });
  await until('the broker starts the process', () => child, 2000);
  const ended = new Promise((r) => child!.once('close', r));
  c.kill('SIGTERM');
  await ended;
});

test('without a broker the launcher refuses', () => {
  const r = spawnSync(process.execPath, ['--no-warnings', LAUNCH, 'exec'], { env: { PATH: process.env.PATH! }, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no broker socket/);
});

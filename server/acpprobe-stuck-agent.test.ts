// An agent that ignores SIGTERM (acpprobe.ts): its sign-in check still ends at its timeout and the process is killed
// outright, so the next check gets an answer instead of waiting on a stuck probe.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpprobe-stuck-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
process.env.TASKDESK_MOBILE = '0';
delete process.env.TASKDESK_MODE;
// Node itself stands in for the agent's CLI: it ignores SIGTERM, writes its pid and then never answers.
process.env.TASKDESK_ACP_OPENCODE_BIN = process.execPath;
const stuck = (pidFile: string) => ['-e', `process.on('SIGTERM', () => {}); require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`];

const { acpRun } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');
const opencode = agentSpec('opencode')!;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pids: number[] = [];
const pidOf = (f: string) => {
  const pid = fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0;
  if (pid > 0 && !pids.includes(pid)) pids.push(pid);
  return pid;
};
after(() => {
  // Whatever a failing run left behind.
  for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
  fs.rmSync(dir, { recursive: true, force: true });
});

// On Windows kill() is TerminateProcess: no process can ignore it, so the hang cannot happen there.
const skip = process.platform === 'win32' ? 'Windows has no SIGTERM a process can ignore' : false;

test('a sign-in check that ignores SIGTERM ends at its timeout and its process is killed', { skip }, async () => {
  const pidFile = path.join(dir, 'check.pid');
  let settled: { ok: boolean } | null = null;
  // The timeout leaves Node the time to start and set its SIGTERM handler first.
  void acpRun(opencode, null, stuck(pidFile), 5000).then((r) => (settled = r));
  await until('the stand-in started', () => pidOf(pidFile) > 0, 10_000);
  await until('acpRun settled after its timeout', () => settled, 15_000);
  assert.equal(settled!.ok, false);
  await until('the stand-in is gone', () => !alive(pidOf(pidFile)), 10_000);
});

// A PreToolUse hook of the own agent loop that leaves a background process on its stdout/stderr must not hold the
// tool call: the hook is done when its own process exits (plus a short drain).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';
import { runHook } from './loophooks.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loophooks-'));

test('a hook that exits but leaves a background child on its pipes is done (#3248)', async () => {
  let done = false;
  let value: unknown;
  void runHook({ command: 'sleep 30 & exit 0', timeoutMs: 600_000, source: 'test' }, { tool_name: 'Bash', tool_input: { command: 'ls' } }, { cwd: dir }).then((v) => ((done = true), (value = v)));
  await until('runHook to settle while the background child still runs', () => done, 15_000);
  assert.equal(value, null);
});

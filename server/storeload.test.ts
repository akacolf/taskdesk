// tasks.json that does not read is kept as tasks.json.broken-<ts> (setAside), never saved over by the next save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STORE = fileURLToPath(new URL('./store.ts', import.meta.url));

function runStore(dataDir: string, code: string) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, TASKDESK_DATA: dataDir, TASKDESK_MOBILE: '0' },
    encoding: 'utf8',
  });
}

test('corrupt tasks.json is preserved as tasks.json.broken-* before any subsequent write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storeload-'));
  try {
    const corrupt = '[{"id":"11111111","title":"Important task"';
    fs.writeFileSync(path.join(dir, 'tasks.json'), corrupt);
    const r = runStore(
      dir,
      `import * as store from ${JSON.stringify(STORE)};
       const before = store.listTasks().length;
       store.createTask({ prompt: 'new', cwd: ${JSON.stringify(dir)}, model: 'm' });
       store.flushTasks();
       console.log(JSON.stringify({ before, after: store.listTasks().length }));`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { before: 0, after: 1 });
    assert.match(r.stderr, /tasks\.json\.broken-/);
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('tasks.json.broken-'));
    assert.equal(backups.length, 1, `expected one .broken backup, found: ${fs.readdirSync(dir)}`);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), corrupt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

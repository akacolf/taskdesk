// The Mac guard's own file (mac-guard.json): one that does not read is kept aside and the guard stays on (fail closed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guardfile-'));
const file = path.join(dir, 'mac-guard.json');
process.env.TASKDESK_MAC_GUARD_FILE = file;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const mac = await import('./macguardmac.ts');

const JOB = { t: 'run' }; // needs the "shell" scope
const good = { mac: 'a1b2c3d4e5f6a7b8c9d0e1f2', on: true, key: 'PAIRED-PHONE-KEY', pairedAt: 1765000000000, grants: [] };
const cut = JSON.stringify(good, null, 1).slice(0, 60);
const aside = () => fs.readdirSync(dir).filter((f) => f.startsWith('mac-guard.json.broken-'));

test('a file that was cut off is kept, and the guard stays on', () => {
  fs.writeFileSync(file, cut);
  const r = mac.allowed(JOB);
  assert.equal(r.ok, false, 'a job still needs an approval');
  assert.equal(mac.guardInfo().on, true);
  assert.equal(mac.guardInfo().paired, false, 'the phone is not trusted again by itself');
  assert.equal(aside().length, 1);
  assert.equal(fs.readFileSync(path.join(dir, aside()[0]), 'utf8'), cut, 'the damaged file is kept as it was');
  const now = JSON.parse(fs.readFileSync(file, 'utf8')) as { mac: string; on?: boolean; key?: string };
  assert.equal(now.on, true);
  assert.equal(now.key, undefined);
  assert.notEqual(now.mac, good.mac);
  // JSON without a Mac id counts as damaged too
  fs.rmSync(file);
  fs.writeFileSync(file, 'null');
  assert.equal(mac.allowed(JOB).ok, false);
});

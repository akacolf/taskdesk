import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-modelnames-'));
process.env.TASKDESK_DATA = dataDir;
fs.writeFileSync(path.join(dataDir, 'model-names.json'), '[]');
const { cleanName, displayName, learnNames, resetNames } = await import('./modelnames.ts');

test('cleanName strips short maker prefix', () => {
  assert.equal(cleanName('Z.ai: GLM 5.4'), 'GLM 5.4');
  assert.equal(cleanName('Amazon Ergo'), 'Amazon Ergo');
});

test('learnNames replaces a non-object JSON array on disk', () => {
  resetNames(null);
  learnNames([{ id: 'acme/coder', name: 'Acme: Coder' }]);
  assert.equal(displayName('acme/coder'), 'Coder');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'model-names.json'), 'utf8'));
  assert.deepEqual(saved, { 'acme/coder': 'Coder' });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

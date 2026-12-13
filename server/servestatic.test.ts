import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveStaticFile } from './routes/router.ts';

test('resolveStaticFile enforces path separator boundary and serves files inside dist', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdesk-static-'));
  try {
    const dist = path.join(base, 'dist');
    const siblingDir = path.join(base, 'dist-secret');
    fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
    fs.mkdirSync(siblingDir, { recursive: true });

    const appJs = path.join(dist, 'app.js');
    const nestedJs = path.join(dist, 'assets', 'main.js');
    fs.writeFileSync(appJs, 'console.log("ok");');
    fs.writeFileSync(nestedJs, 'console.log("nested");');
    fs.writeFileSync(path.join(siblingDir, 'leak.txt'), 'secret');
    fs.writeFileSync(path.join(base, 'dist-secret.txt'), 'secret');

    assert.equal(resolveStaticFile(dist, '/app.js'), appJs);
    assert.equal(resolveStaticFile(dist, '/assets/main.js'), nestedJs);
    assert.equal(resolveStaticFile(dist, '/../dist-secret/leak.txt'), null);
    assert.equal(resolveStaticFile(dist, '/../dist-secret.txt'), null);
    assert.equal(resolveStaticFile(dist, '/'), null);
    assert.equal(resolveStaticFile(dist, ''), null);
    assert.equal(resolveStaticFile(dist, '/assets'), null);
    assert.equal(resolveStaticFile(dist, '/missing.js'), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

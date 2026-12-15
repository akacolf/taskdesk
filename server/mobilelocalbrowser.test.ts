import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mpv-data-'));
process.env.TASKDESK_DATA = data;
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-mpv-work-')));
fs.writeFileSync(path.join(work, 'page.html'), '<html><head></head><body><img src="a.png"></body></html>');
fs.writeFileSync(path.join(work, 'a.png'), 'png');
const { localBrowserUrlFor } = await import('./localbrowser.ts');
const { mobileHandler } = await import('./mobile.ts');
after(() => {
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(work, { recursive: true, force: true });
});

test("the phone's web view opens a task's files without the bearer token; the API still needs it", async () => {
  const url = localBrowserUrlFor({ id: 't', cwd: work }, 'page.html');
  let apiCalls = 0;
  const server = http.createServer(mobileHandler(async () => void apiCalls++, () => {}, async () => undefined));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const page = await fetch(base + url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /^sandbox /);
    assert.equal(await (await fetch(base + url.replace('page.html', 'a.png'))).text(), 'png');
    assert.equal((await fetch(`${base}/local-browser/AAAAAAAAAAAAAAAAAAAAAA/page.html`)).status, 404);
    assert.equal((await fetch(`${base}/api/tasks`)).status, 401);
    assert.equal(apiCalls, 0);
  } finally {
    server.close();
  }
});

// Settings › Tasks and replies on the phone apps: GET/POST /api/settings/personal (routes/settings.ts) and the dictation
// choices at GET /api/speech/prefs (routes/speech.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-personalsettings-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
fs.mkdirSync(path.join(dir, 'Source', 'proj'), { recursive: true });

const { getSettings } = await import('./settings.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

type View = { smartOrder: boolean; bots: boolean; onlyMine: boolean; sameTask: boolean; quietFyi: boolean; fullContext: boolean; defaultFolder: string | null };

test('GET /api/settings/personal reads the switches with their defaults', async () => {
  const r = await callApi(LOCAL_CTX, 'GET', '/api/settings/personal');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { smartOrder: false, bots: true, onlyMine: false, sameTask: false, quietFyi: true, fullContext: false, defaultFolder: null });
});

test('POST /api/settings/personal saves one switch at a time and answers the whole view', async () => {
  for (const key of ['smartOrder', 'bots', 'onlyMine', 'sameTask', 'quietFyi', 'fullContext'] as const) {
    const was = ((await callApi(LOCAL_CTX, 'GET', '/api/settings/personal')).body as View)[key];
    const r = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { [key]: !was });
    assert.equal(r.status, 200, key);
    assert.equal((r.body as View)[key], !was, key);
    assert.equal(getSettings(null)[key], !was, key);
  }
});

test('POST /api/settings/personal refuses anything else', async () => {
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', {})).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { smartOrder: true, bots: true })).status, 400, 'one at a time');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { smartOrder: 'yes' })).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { name: 'Kim' })).status, 400, 'only the listed settings');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { onboarded: true })).status, 400);
});

test('the default folder is a folder in the home folder, or none', async () => {
  const set = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: path.join(dir, 'Source', 'proj') });
  assert.equal(set.status, 200);
  assert.equal((set.body as View).defaultFolder, '~/Source/proj');
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: '/nonexistent/folder' })).status, 400);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: 7 })).status, 400);
  const none = await callApi(LOCAL_CTX, 'POST', '/api/settings/personal', { defaultFolder: null });
  assert.equal((none.body as View).defaultFolder, null);
});

test('GET /api/speech/prefs answers the dictation choices and the app language', async () => {
  const r = await callApi(LOCAL_CTX, 'GET', '/api/speech/prefs');
  assert.equal(r.status, 200);
  const b = r.body as { prefs: { languages: string[]; words: unknown[]; snippets: unknown[] }; appLanguage: string };
  assert.deepEqual(b.prefs.languages, []);
  assert.ok(Array.isArray(b.prefs.words) && Array.isArray(b.prefs.snippets));
  assert.ok(b.appLanguage === 'en' || b.appLanguage === 'de');
  const saved = await callApi(LOCAL_CTX, 'POST', '/api/speech/prefs', { languages: ['de', 'en'] });
  assert.deepEqual((saved.body as { prefs: { languages: string[] } }).prefs.languages, ['de', 'en']);
});

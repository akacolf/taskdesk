// The preview always shows the newest version: the same address opened again gets a higher rev, and a write of a
// watched file bumps its preview entry by itself (server/previewwatch.ts).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-pvwatch-')));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const pv = await import('./localbrowser.ts');
const watch = await import('./previewwatch.ts');
const { until } = await import('./testuntil.ts');

after(() => {
  watch.stopPreviewWatch();
  store.flushTasks();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('addLocalBrowserPage: the same address opened again always gets a higher rev', () => {
  let l = store.addLocalBrowserPage(undefined, '/preview/tok/a.html', 'A', 100, undefined, 5000);
  assert.equal(l[0].rev, 5000);
  // The file did not change (the same mtime), but the agent opened it again: still newer.
  l = store.addLocalBrowserPage(l, '/preview/tok/a.html', 'A v2', 200, undefined, 5000);
  assert.equal(l[0].rev, 5001);
  // A web page has no file: its open time.
  const w = store.addLocalBrowserPage(l, 'http://localhost:5173/', 'App', 300);
  assert.equal(w[0].rev, 300);
  assert.equal(store.addLocalBrowserPage(w, 'http://localhost:5173/', '', 301)[0].rev, 301);
});

test('bumpLocalBrowserPage: a newer rev comes first with its time; an older or unknown one changes nothing', () => {
  const l = [
    { url: '/b', label: 'B', at: 2, rev: 2 },
    { url: '/a', label: 'A', at: 1, rev: 1 },
  ];
  const b = store.bumpLocalBrowserPage(l, '/a', 9, 10)!;
  assert.deepEqual(b.map((p) => [p.url, p.rev, p.at]), [['/a', 9, 10], ['/b', 2, 2]]);
  assert.equal(store.bumpLocalBrowserPage(l, '/a', 1, 10), l);
  assert.equal(store.bumpLocalBrowserPage(l, '/zzz', 99, 10), l);
});

test('a write of a watched file bumps its preview entry (also a rename over it), until the task is archived', async () => {
  const site = path.join(dir, 'site');
  fs.mkdirSync(site);
  const file = path.join(site, 'drafts.html');
  fs.writeFileSync(file, '<h1>v1</h1>');
  const t = store.createTask({ prompt: 'p', cwd: site, model: 'sonnet' });
  const url = pv.localBrowserUrlFor({ id: t.id, cwd: site }, file);
  const rev0 = watch.watchPreview(t.id, url)!;
  assert.ok(rev0 > 0);
  store.updateTask(t.id, { localBrowserPages: store.addLocalBrowserPage(undefined, url, 'Drafts', Date.now(), file, rev0) });
  assert.deepEqual(watch.watchedPreviews().map((w) => w.file), [file]);

  // v2: written in place.
  const t2 = Date.now() / 1000 + 5;
  fs.writeFileSync(file, '<h1>v2</h1>');
  fs.utimesSync(file, t2, t2);
  await until('v2 bumps the rev', () => (store.getTask(t.id)!.localBrowserPages![0].rev ?? 0) >= Math.round(t2 * 1000));
  // v3: a new file renamed over it (how many editors and tools save).
  const t3 = t2 + 5;
  fs.writeFileSync(file + '.tmp', '<h1>v3</h1>');
  fs.utimesSync(file + '.tmp', t3, t3);
  fs.renameSync(file + '.tmp', file);
  await until('v3 (renamed over it) bumps the rev', () => (store.getTask(t.id)!.localBrowserPages![0].rev ?? 0) >= Math.round(t3 * 1000));

  // Archived: the next write is not watched any more.
  store.updateTask(t.id, { status: 'archived' });
  const t4 = t3 + 5;
  fs.utimesSync(file, t4, t4);
  await until('the archived task is not watched', () => watch.watchedPreviews().length === 0);
  assert.ok((store.getTask(t.id)!.localBrowserPages![0].rev ?? 0) < Math.round(t4 * 1000));
});

test('only the newest PER_TASK files of a task are watched; a folder watches its index.html', () => {
  const site = path.join(dir, 'many');
  fs.mkdirSync(path.join(site, 'app'), { recursive: true });
  fs.writeFileSync(path.join(site, 'app', 'index.html'), 'x');
  const t = store.createTask({ prompt: 'p', cwd: site, model: 'sonnet' });
  for (let i = 0; i < watch.PER_TASK + 2; i++) {
    const f = path.join(site, `f${i}.html`);
    fs.writeFileSync(f, 'x');
    watch.watchPreview(t.id, pv.localBrowserUrlFor({ id: t.id, cwd: site }, f), 1000 + i);
  }
  watch.watchPreview(t.id, pv.localBrowserUrlFor({ id: t.id, cwd: site }, path.join(site, 'app')), 5000);
  const mine = watch.watchedPreviews().filter((w) => w.task === t.id).map((w) => path.basename(w.file)).sort();
  assert.equal(mine.length, watch.PER_TASK);
  assert.ok(mine.includes('index.html'));
  assert.ok(!mine.includes('f0.html'));
  // Not a file preview: nothing to watch.
  assert.equal(watch.watchPreview(t.id, 'http://localhost:5173/'), undefined);
});

test('replacing a watched file with an older timestamp still advances its preview revision', async () => {
  const site = path.join(dir, 'backdated');
  fs.mkdirSync(site);
  const file = path.join(site, 'index.html');
  fs.writeFileSync(file, '<h1>Current</h1>');
  const task = store.createTask({ prompt: 'p', cwd: site, model: 'sonnet' });
  const url = pv.localBrowserUrlFor({ id: task.id, cwd: site }, file);
  const mtime = watch.watchPreview(task.id, url)!;
  const first = store.addLocalBrowserPage(undefined, url, '', Date.now(), file, mtime);
  const reopened = store.addLocalBrowserPage(first, url, '', Date.now(), file, mtime);
  store.updateTask(task.id, { localBrowserPages: reopened });

  const replacement = file + '.tmp';
  fs.writeFileSync(replacement, '<h1>Restored</h1>');
  const earlier = mtime / 1000 - 10;
  fs.utimesSync(replacement, earlier, earlier);
  fs.renameSync(replacement, file);
  await until('the restored file bumps the revision past the reopened preview', () =>
    (store.getTask(task.id)?.localBrowserPages?.[0]?.rev ?? 0) > reopened[0].rev!);

  // The older file time must not move the public revision backwards.
  assert.equal(store.getTask(task.id)?.localBrowserPages?.[0]?.rev, reopened[0].rev! + 1);
});

// Task message bookmarks (routes/tasks.ts + web/bookmarks.ts): add, auto-derive excerpt/role from events, edit note,
// order by conversation position, remove, and reject invalid input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bookmarks-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { createTask, addEvent, getTask } = await import('./store.ts');

const api = async (method: 'GET' | 'POST', p: string, body?: Record<string, unknown>) =>
  (await callApi(LOCAL_CTX, method, p, body)) as { status: number; body: any };

test('task bookmarks: add, auto-derive excerpt & role, edit note, sort by chat order, remove', async () => {
  const task = createTask({ prompt: 'Investigate caching', cwd: dir, model: 'claude-sonnet-4-6' });
  const ev1 = addEvent(task.id, { kind: 'user', text: 'Can we cache the manifest?', by: 'person', mode: 'wait' });
  const ev2 = addEvent(task.id, { kind: 'assistant', text: '## Plan\nYes, use an **ETag** and `Cache-Control`.' });

  // Initially empty
  const empty = await api('GET', `/api/tasks/${task.id}/bookmarks`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.bookmarks, []);

  // Bookmark second message first, letting the server derive excerpt & role from the event
  const b2 = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: ev2.id, note: 'Cache strategy' });
  assert.equal(b2.status, 200, JSON.stringify(b2.body));
  assert.equal(b2.body.bookmark.evId, ev2.id);
  assert.equal(b2.body.bookmark.role, 'assistant');
  assert.match(b2.body.bookmark.excerpt, /Plan Yes, use an/);
  assert.equal(b2.body.bookmark.note, 'Cache strategy');

  // Bookmark first message second
  const b1 = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: ev1.id });
  assert.equal(b1.status, 200, JSON.stringify(b1.body));
  assert.equal(b1.body.bookmark.role, 'user');
  assert.equal(b1.body.bookmark.excerpt, 'Can we cache the manifest?');

  // GET returns bookmarks sorted in conversation order (ev1 before ev2)
  const listed = await api('GET', `/api/tasks/${task.id}/bookmarks`);
  assert.equal(listed.status, 200);
  assert.deepEqual(
    listed.body.bookmarks.map((b: any) => b.evId),
    [ev1.id, ev2.id],
  );

  // Update note and clear note
  const edited = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: ev1.id, note: 'Original ask' });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.bookmark.note, 'Original ask');

  const cleared = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: ev1.id, note: '' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.bookmark.note, undefined);

  // Remove one bookmark
  const removed = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: ev2.id, remove: true });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.removed, true);
  assert.deepEqual(
    getTask(task.id)?.bookmarks?.map((b) => b.evId),
    [ev1.id],
  );

  // Validation and 404
  const bad = await api('POST', `/api/tasks/${task.id}/bookmarks`, { evId: '' });
  assert.equal(bad.status, 400);
  const missing = await api('GET', '/api/tasks/no-such-task/bookmarks');
  assert.equal(missing.status, 404);
});

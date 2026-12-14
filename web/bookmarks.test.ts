import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBookmark,
  bookmarkExcerpt,
  bookmarkRole,
  isBookmarked,
  MAX_BOOKMARKS,
  MAX_EXCERPT,
  MAX_NOTE,
  nextBookmarkId,
  sortBookmarks,
  type Bookmark,
} from './bookmarks.ts';

test('bookmarkExcerpt: strips markdown, cites, whitespace and clamps long text', () => {
  assert.equal(bookmarkExcerpt({ kind: 'user', text: '  Hello   world\n\nagain  ' }), 'Hello world again');
  assert.equal(
    bookmarkExcerpt({ kind: 'assistant', text: '## Summary\nCheck [the PR](https://example.com) and `run()`.\n```ts\nconst x = 1;\n```' }),
    'Summary Check the PR and run(). [code]',
  );
  assert.equal(bookmarkExcerpt({ kind: 'ask', question: 'Deploy to staging?' }), 'Deploy to staging?');
  assert.equal(bookmarkExcerpt({ kind: 'done', summary: 'Shipped the fix.' }), 'Shipped the fix.');
  assert.equal(bookmarkExcerpt({ kind: 'user', text: '', voice: { path: 'a.webm' } }), 'Voice message');

  const long = 'a'.repeat(MAX_EXCERPT + 30);
  const clamped = bookmarkExcerpt({ kind: 'user', text: long });
  assert.equal(Array.from(clamped).length, MAX_EXCERPT);
  assert.ok(clamped.endsWith('…'));
});

test('bookmarkRole: maps event kinds to user, assistant or card', () => {
  assert.equal(bookmarkRole('user'), 'user');
  assert.equal(bookmarkRole('assistant'), 'assistant');
  assert.equal(bookmarkRole('ask'), 'card');
  assert.equal(bookmarkRole('done'), 'card');
});

test('applyBookmark: add, edit note, clear note, remove, validate', () => {
  // Invalid id rejected
  const bad = applyBookmark([], { evId: '' });
  assert.ok('error' in bad);
  const badChars = applyBookmark([], { evId: '../etc/passwd' });
  assert.ok('error' in badChars);

  // Add
  const added = applyBookmark([], { evId: 'ev-1', excerpt: 'First message', role: 'assistant', note: 'Key decision' }, 1000, 'Alice');
  assert.ok(!('error' in added));
  assert.equal(added.list.length, 1);
  assert.deepEqual(added.bookmark, {
    evId: 'ev-1',
    excerpt: 'First message',
    role: 'assistant',
    note: 'Key decision',
    at: 1000,
    by: 'Alice',
  });
  assert.equal(isBookmarked(added.list, 'ev-1'), true);
  assert.equal(isBookmarked(added.list, 'ev-2'), false);

  // Update note preserves original `at`, `by`, `excerpt`, `role`
  const edited = applyBookmark(added.list, { evId: 'ev-1', note: 'Updated note' }, 2000, 'Bob');
  assert.ok(!('error' in edited));
  assert.equal(edited.bookmark?.at, 1000);
  assert.equal(edited.bookmark?.by, 'Alice');
  assert.equal(edited.bookmark?.excerpt, 'First message');
  assert.equal(edited.bookmark?.note, 'Updated note');

  // Empty string clears note
  const cleared = applyBookmark(edited.list, { evId: 'ev-1', note: '   ' }, 3000);
  assert.ok(!('error' in cleared));
  assert.equal(cleared.bookmark?.note, undefined);

  // Note is clamped to MAX_NOTE
  const longNote = applyBookmark(cleared.list, { evId: 'ev-1', note: 'x'.repeat(MAX_NOTE + 20) }, 3500);
  assert.ok(!('error' in longNote));
  assert.equal(Array.from(longNote.bookmark!.note!).length, MAX_NOTE);

  // Remove returns the removed bookmark
  const removed = applyBookmark(longNote.list, { evId: 'ev-1', remove: true });
  assert.ok(!('error' in removed));
  assert.equal(removed.removed, true);
  assert.equal(removed.bookmark?.evId, 'ev-1');
  assert.equal(removed.list.length, 0);

  // Idempotent remove on absent bookmark
  const again = applyBookmark([], { evId: 'ev-1', remove: true });
  assert.ok(!('error' in again));
  assert.equal(again.removed, true);
  assert.equal(again.bookmark, null);
});

test('applyBookmark: enforces MAX_BOOKMARKS limit on new entries, allows editing existing at limit', () => {
  const full: Bookmark[] = Array.from({ length: MAX_BOOKMARKS }, (_, i) => ({
    evId: `ev-${i}`,
    excerpt: `Msg ${i}`,
    role: 'assistant',
    at: i,
  }));
  const over = applyBookmark(full, { evId: 'ev-extra', excerpt: 'Too many' });
  assert.ok('error' in over);
  const editAtLimit = applyBookmark(full, { evId: 'ev-0', note: 'Still editable' });
  assert.ok(!('error' in editAtLimit));
  assert.equal(editAtLimit.bookmark?.note, 'Still editable');
});

test('sortBookmarks and nextBookmarkId: follows conversation order and wraps cleanly', () => {
  const list: Bookmark[] = [
    { evId: 'e3', excerpt: 'Third', role: 'assistant', at: 100 },
    { evId: 'e1', excerpt: 'First', role: 'user', at: 300 },
    { evId: 'e2', excerpt: 'Second', role: 'assistant', at: 200 },
  ];
  const events = [{ id: 'e0' }, { id: 'e1' }, { id: 'e2' }, { id: 'e3' }];

  assert.deepEqual(
    sortBookmarks(list, events).map((b) => b.evId),
    ['e1', 'e2', 'e3'],
  );
  // Without event order, falls back to bookmark time
  assert.deepEqual(
    sortBookmarks(list).map((b) => b.evId),
    ['e3', 'e2', 'e1'],
  );

  // Cycling forward
  assert.deepEqual(nextBookmarkId(list, null, 1, events), { evId: 'e1', index: 0, total: 3 });
  assert.deepEqual(nextBookmarkId(list, 'e1', 1, events), { evId: 'e2', index: 1, total: 3 });
  assert.deepEqual(nextBookmarkId(list, 'e3', 1, events), { evId: 'e1', index: 0, total: 3 });

  // Cycling backward
  assert.deepEqual(nextBookmarkId(list, null, -1, events), { evId: 'e3', index: 2, total: 3 });
  assert.deepEqual(nextBookmarkId(list, 'e1', -1, events), { evId: 'e3', index: 2, total: 3 });
  assert.deepEqual(nextBookmarkId(list, 'e2', -1, events), { evId: 'e1', index: 0, total: 3 });

  // Empty list
  assert.equal(nextBookmarkId([], null, 1, events), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold } from './find.ts';
import { foundInArchive, taskMatches } from './tasksearch.ts';

test('the search box finds a task by every word in any order, as the archive search does', () => {
  const t = { title: 'Fix the deploy script', cwd: '/home/ana/shop', prompt: 'The deploy script fails on main' };
  for (const q of ['deploy script', 'fix deploy', 'deploy fix', 'script main', 'shop deploy', '  FIX   Deploy ']) assert.ok(taskMatches(t, fold(q.trim())), q);
  assert.ok(taskMatches({ title: 'İstanbul trip', cwd: '', prompt: 'book hotel' }, fold('hotel istanbul')));
  assert.equal(taskMatches(t, fold('deploy staging')), false, 'every word must be there');
});

test('an archived task shows for the search the service found it for, and only for that one', () => {
  const found = { q: 'zebra', ids: new Set(['a1']) };
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'zebra ', found), true);
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'payment', found), false);
  assert.equal(foundInArchive({ id: 'a1', status: 'input' }, 'zebra', found), false);
});

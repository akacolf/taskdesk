import test from 'node:test';
import assert from 'node:assert/strict';
import { archivableDoneChats, computeProjectStats, isArchivableDoneTask, type ProjectStatTask } from './projectstats.ts';

const task = (over: Partial<ProjectStatTask> & { id: string }): ProjectStatTask => ({
  title: over.id,
  status: 'input',
  busy: false,
  pending: null,
  asking: false,
  costUsd: 0,
  updatedAt: 1_000,
  ...over,
});

test('computeProjectStats aggregates counts, spend, and latest activity', () => {
  const chats: ProjectStatTask[] = [
    task({ id: 'w1', status: 'working', busy: true, costUsd: 0.42, updatedAt: 5_000 }),
    task({ id: 'a1', status: 'input', pending: 'ask', asking: true, costUsd: 0.15, updatedAt: 3_000 }),
    task({ id: 'd1', status: 'input', pending: 'done', costUsd: 1.25, updatedAt: 4_000 }),
    task({ id: 'd2', status: 'input', pending: 'done', bot: { name: 'Bug Bot', face: 'g:bolt:red', job: 'fix', budget: 0, level: 1, dir: '/tmp/bot', since: 1 }, costUsd: 0.3, updatedAt: 2_000 }),
    task({ id: 'ar1', status: 'archived', pending: null, costUsd: 0.88, updatedAt: 1_000 }),
  ];

  const stats = computeProjectStats(chats);
  assert.deepEqual(stats, {
    total: 5,
    active: 4,
    working: 1,
    needsYou: 3,
    done: 1,
    archived: 1,
    costUsd: 3,
    lastActivityAt: 5_000,
  });
});

test('computeProjectStats handles empty project cleanly', () => {
  assert.deepEqual(computeProjectStats([]), {
    total: 0,
    active: 0,
    working: 0,
    needsYou: 0,
    done: 0,
    archived: 0,
    costUsd: 0,
    lastActivityAt: null,
  });
});

test('archivableDoneChats excludes bots, working tasks, asking tasks, and already archived tasks', () => {
  const chats: ProjectStatTask[] = [
    task({ id: 'done-ok', status: 'input', pending: 'done' }),
    task({ id: 'done-bot', status: 'input', pending: 'done', bot: { name: 'Bot', face: 'g:bolt:red', job: 'j', budget: 0, level: 0, dir: '/tmp/bot', since: 1 } }),
    task({ id: 'done-asking', status: 'input', pending: 'done', asking: true }),
    task({ id: 'working', status: 'working', busy: true, pending: 'done' }),
    task({ id: 'reply', status: 'input', pending: 'reply' }),
    task({ id: 'archived', status: 'archived', pending: 'done' }),
  ];
  assert.deepEqual(
    archivableDoneChats(chats).map((t) => t.id),
    ['done-ok'],
  );
  assert.equal(isArchivableDoneTask(chats[0]), true);
  assert.equal(isArchivableDoneTask(chats[1]), false);
});

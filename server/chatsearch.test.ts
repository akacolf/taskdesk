import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventSearchText, makeSnippet, parseSearchTerms, searchTaskChats } from './chatsearch.ts';
import type { ChatEvent, Task } from './store.ts';

function fakeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: 'Sample task',
    prompt: 'Do something',
    cwd: '/tmp/repo',
    status: 'idle',
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  } as Task;
}

test('parseSearchTerms splits words, preserves quoted phrases, deduplicates, and folds Turkish İ/ı', () => {
  assert.deepEqual(parseSearchTerms('  İstanbul  "rate limit"  istanbul  '), ['istanbul', 'rate limit']);
  assert.deepEqual(parseSearchTerms(''), []);
  assert.deepEqual(parseSearchTerms('   '), []);
});

test('eventSearchText ignores hidden events and tool/status noise', () => {
  const hidden: ChatEvent = { id: 'e1', at: 1, kind: 'assistant', text: 'secret rewound', hidden: 'rewound' };
  const tool: ChatEvent = { id: 'e2', at: 2, kind: 'tool', name: 'Bash', summary: 'ls', input: 'ls' };
  const ask: ChatEvent = { id: 'e3', at: 3, kind: 'ask', question: 'Deploy now?', context: 'staging is green', options: [{ label: 'Ship it' }], links: [], commands: [] };
  const done: ChatEvent = { id: 'e4', at: 4, kind: 'done', summary: 'Merged PR #42', links: [] };

  assert.equal(eventSearchText(hidden), null);
  assert.equal(eventSearchText(tool), null);
  assert.deepEqual(eventSearchText(ask), { kind: 'ask', text: 'Deploy now? — staging is green — Ship it' });
  assert.deepEqual(eventSearchText(done), { kind: 'done', text: 'Merged PR #42' });
});

test('makeSnippet centers around the match and computes accurate highlight ranges', () => {
  const long = `${'word '.repeat(40)}ECONNREFUSED on port 5270 ${'more '.repeat(40)}`;
  const { snippet, ranges } = makeSnippet(long, ['econnrefused'], 80);
  assert.ok(snippet.startsWith('…'));
  assert.ok(snippet.endsWith('…'));
  assert.equal(ranges.length, 1);
  const [s, e] = ranges[0];
  assert.equal(snippet.slice(s, e), 'ECONNREFUSED');
});

test('makeSnippet preserves offsets across Turkish İ folding', () => {
  const text = 'İstanbul migration finished cleanly';
  const { snippet, ranges } = makeSnippet(text, ['istanbul', 'migration'], 120);
  assert.equal(ranges.length, 2);
  assert.equal(snippet.slice(ranges[0][0], ranges[0][1]), 'İstanbul');
  assert.equal(snippet.slice(ranges[1][0], ranges[1][1]), 'migration');
});

test('searchTaskChats ranks by task updatedAt, skips archived by default, counts matches, and picks newest matching event', () => {
  const t1 = fakeTask({ id: 't1', title: 'Older task', updatedAt: 1000 });
  const t2 = fakeTask({ id: 't2', title: 'Newer task', updatedAt: 3000 });
  const t3 = fakeTask({ id: 't3', title: 'Archived task', status: 'archived', updatedAt: 5000 });

  const eventsByTask: Record<string, ChatEvent[]> = {
    t1: [
      { id: 'e1', at: 100, kind: 'user', text: 'Fix OAuth callback timeout', by: 'person', mode: 'continue' },
      { id: 'e2', at: 200, kind: 'assistant', text: 'The OAuth callback timeout was fixed in gateway.ts' },
      { id: 'e3', at: 300, kind: 'assistant', text: 'OAuth callback timeout (hidden)', hidden: 'rewound' },
    ],
    t2: [
      { id: 'e4', at: 400, kind: 'error', text: 'OAuth callback timeout from upstream' },
    ],
    t3: [
      { id: 'e5', at: 500, kind: 'done', summary: 'Resolved OAuth callback timeout', links: [] },
    ],
  };

  const active = searchTaskChats([t1, t2, t3], (id) => eventsByTask[id] ?? [], { q: 'oauth timeout' });
  assert.equal(active.hits.length, 2);
  assert.equal(active.hits[0].taskId, 't2');
  assert.equal(active.hits[0].eventKind, 'error');
  assert.equal(active.hits[0].matches, 1);
  assert.equal(active.hits[1].taskId, 't1');
  assert.equal(active.hits[1].eventId, 'e2'); // newest non-hidden match
  assert.equal(active.hits[1].matches, 2);
  assert.equal(active.truncated, false);

  const withArchived = searchTaskChats([t1, t2, t3], (id) => eventsByTask[id] ?? [], { q: 'oauth timeout', archived: true });
  assert.equal(withArchived.hits.length, 3);
  assert.equal(withArchived.hits[0].taskId, 't3');
  assert.equal(withArchived.hits[0].archived, true);

  const limited = searchTaskChats([t1, t2, t3], (id) => eventsByTask[id] ?? [], { q: 'oauth timeout', archived: true, limit: 2 });
  assert.equal(limited.hits.length, 2);
  assert.equal(limited.truncated, true);
});

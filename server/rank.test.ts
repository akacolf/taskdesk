import test from 'node:test';
import assert from 'node:assert/strict';
import { rankPatches, rankPrompt, readRank } from './rank.ts';

test('readRank keeps order, drops unknown and repeated ids', () => {
  assert.deepEqual(readRank('b\n2. x\nzzz\nb\na | note\n', ['a', 'b', 'c']), ['b', 'a']);
});
test('rankPatches ranks 1..n and clears the rest', () => {
  const p = rankPatches(['b', 'a'], [{ id: 'a' }, { id: 'b', rank: 1 }, { id: 'c', rank: 3 }]);
  assert.deepEqual(p, [{ id: 'a', rank: 2 }, { id: 'c', rank: null }]);
});
test('rankPrompt has one line per task', () => {
  const s = rankPrompt([{ id: 'a', title: 'T', pending: 'done', updatedAt: 0 }], 120_000);
  assert.equal(s, 'a | T | done | waiting 2 min');
});

test('rankPrompt: a title cut at 80 never ends in half an emoji (strict model APIs refuse a lone surrogate)', () => {
  const s = rankPrompt([{ id: 'a', title: `${'t'.repeat(79)}😀 more`, pending: 'done', updatedAt: 0 }], 0);
  assert.ok(s.includes(`a | ${'t'.repeat(79)} | done`), s);
});

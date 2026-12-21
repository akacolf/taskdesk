import test from 'node:test';
import assert from 'node:assert/strict';
import { rankPatches, rankPrompt, readRank } from './rank.ts';

test('readRank keeps order, drops unknown and repeated ids', () => {
  assert.deepEqual(readRank('b\n2. x\nzzz\nb\na | note\n', ['a', 'b', 'c']), ['b', 'a']);
  assert.deepEqual(readRank('`t1`\nt2.\nt3: urgent\n1.t4', ['t1', 't2', 't3', 't4']), ['t1', 't2', 't3', 't4']);
});
test('rankPatches ranks 1..n and clears the rest', () => {
  const p = rankPatches(['b', 'a'], [{ id: 'a' }, { id: 'b', rank: 1 }, { id: 'c', rank: 3 }]);
  assert.deepEqual(p, [{ id: 'a', rank: 2 }, { id: 'c', rank: null }]);
});
test('rankPrompt has one line per task', () => {
  const s = rankPrompt([{ id: 'a', title: 'T', pending: 'done', updatedAt: 0 }], 120_000);
  assert.equal(s, 'a | T | done | waiting 2 min');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatTail, tailParam } from './chattail.ts';

const ev = (i: number, kind = 'assistant') => ({ id: `e${i}`, kind });

test('a short chat comes whole', () => {
  const all = [ev(1), ev(2)];
  assert.deepEqual(chatTail(all, 5), { events: all, older: 0 });
});

test('a long chat keeps its last events', () => {
  const all = Array.from({ length: 10 }, (_, i) => ev(i));
  const r = chatTail(all, 3);
  assert.deepEqual(r.events.map((e) => e.id), ['e7', 'e8', 'e9']);
  assert.equal(r.older, 7);
});

test('the newest older question and done card come along, in order', () => {
  const all = [ev(0, 'ask'), ev(1, 'done'), ev(2, 'ask'), ev(3), ev(4), ev(5)];
  const r = chatTail(all, 2);
  assert.deepEqual(r.events.map((e) => e.id), ['e1', 'e2', 'e4', 'e5']);
  assert.equal(r.older, 2);
});

test('no older card when the tail has one of that kind', () => {
  const all = [ev(0, 'ask'), ev(1), ev(2, 'ask'), ev(3)];
  assert.deepEqual(chatTail(all, 2).events.map((e) => e.id), ['e2', 'e3']);
});

test('tail parameter', () => {
  assert.equal(tailParam('60'), 60);
  for (const v of [null, '', '0', '-1', '1.5', 'x', '5000']) assert.equal(tailParam(v), undefined);
});

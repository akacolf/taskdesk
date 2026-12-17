import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldChat, screenState } from './screen.ts';

const hold = { since: 1, until: 2, paused: null, watched: true };

test('the state of a hold', () => {
  assert.equal(screenState(null), 'off');
  assert.equal(screenState({ screen: null }), 'off');
  assert.equal(screenState({ screen: hold }), 'driving');
  assert.equal(screenState({ screen: { ...hold, watched: false } }), 'unwatched');
  assert.equal(screenState({ screen: { ...hold, paused: 5 } }), 'paused');
});

test('the held chat is the person’s own', () => {
  const a = { id: 'a', screen: null, owner: 'x' };
  const b = { id: 'b', screen: hold, owner: 'bob' };
  const c = { id: 'c', screen: hold, owner: 'me' };
  assert.equal(heldChat([a, b, c], (t) => t.owner === 'me')?.id, 'c');
  assert.equal(heldChat([a, b], (t) => t.owner === 'me'), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_STEPS, completeDemoStep, currentDemoStep, initialDemoState, markWrongKey, matchDemoKey } from './tourDemoFlow.ts';

test('demo flow steps through reply (1), archive (E), later (H), and command palette (⌘K/Ctrl+K)', () => {
  assert.deepEqual(DEMO_STEPS, ['reply', 'archive', 'later', 'palette']);

  let s = initialDemoState();
  assert.equal(currentDemoStep(s), 'reply');
  assert.equal(matchDemoKey('reply', { key: '1' }), 'match');
  assert.equal(matchDemoKey('reply', { key: '2' }), 'wrong');
  assert.equal(matchDemoKey('reply', { key: 's' }), 'skip');
  assert.equal(matchDemoKey('reply', { key: 'Shift' }), 'ignore');

  s = markWrongKey(s);
  assert.equal(s.wrongKey, true);
  assert.equal(s.step, 0);

  s = completeDemoStep(s);
  assert.equal(s.wrongKey, false);
  assert.equal(s.tasks.find((t) => t.id === 'pricing')?.state, 'working');
  assert.equal(currentDemoStep(s), 'archive');

  assert.equal(matchDemoKey('archive', { key: 'e' }), 'match');
  assert.equal(matchDemoKey('archive', { key: 'E' }), 'match');
  s = completeDemoStep(s);
  assert.equal(s.tasks.find((t) => t.id === 'signup')?.state, 'archived');
  assert.equal(currentDemoStep(s), 'later');

  assert.equal(matchDemoKey('later', { key: 'h' }), 'match');
  s = completeDemoStep(s);
  assert.equal(s.tasks.find((t) => t.id === 'report')?.state, 'later');
  assert.equal(currentDemoStep(s), 'palette');

  assert.equal(matchDemoKey('palette', { key: 'k', metaKey: true }), 'match');
  assert.equal(matchDemoKey('palette', { key: 'k', ctrlKey: true }), 'match');
  assert.equal(matchDemoKey('palette', { key: 'k' }), 'wrong');
  s = completeDemoStep(s);
  assert.equal(s.paletteOpen, true);
  assert.equal(s.done, true);
  assert.equal(currentDemoStep(s), null);
});

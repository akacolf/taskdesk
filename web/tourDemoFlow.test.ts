import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_STEPS, completeDemoStep, currentDemoStep, demoDone, initialDemoState, markWrongKey, matchDemoKey } from './tourDemoFlow.ts';

test('the demo goes through 1, E, H and the palette key, each moving its demo task', () => {
  assert.deepEqual(DEMO_STEPS, ['reply', 'archive', 'later', 'palette']);
  let s = initialDemoState();
  assert.equal(currentDemoStep(s), 'reply');

  s = markWrongKey(s);
  assert.equal(s.wrong, true);
  assert.equal(currentDemoStep(s), 'reply');

  s = completeDemoStep(s);
  assert.equal(s.wrong, false);
  assert.equal(s.tasks.find((t) => t.id === 'pricing')?.kind, 'working');
  assert.equal(currentDemoStep(s), 'archive');
  s = completeDemoStep(s);
  assert.equal(s.tasks.find((t) => t.id === 'signup')?.state, 'archived');
  s = completeDemoStep(s);
  assert.equal(s.tasks.find((t) => t.id === 'report')?.state, 'later');
  assert.equal(currentDemoStep(s), 'palette');
  assert.equal(demoDone(s), false);
  s = completeDemoStep(s);
  assert.equal(s.paletteOpen, true);
  assert.equal(demoDone(s), true);
  assert.equal(currentDemoStep(s), null);
  assert.equal(completeDemoStep(s), s, 'nothing after the last step');
  assert.equal(markWrongKey(s), s);
});

test('the keys: the asked one matches, other letters and digits are wrong, the wizard keeps its own keys', () => {
  assert.equal(matchDemoKey('reply', { key: '1' }, true), 'match');
  assert.equal(matchDemoKey('reply', { key: '2' }, true), 'match', 'either answer of the card');
  assert.equal(matchDemoKey('reply', { key: '3' }, true), 'wrong');
  assert.equal(matchDemoKey('archive', { key: 'e' }, false), 'match');
  assert.equal(matchDemoKey('archive', { key: 'E' }, false), 'match');
  assert.equal(matchDemoKey('archive', { key: 'E', shiftKey: true }, false), 'wrong');
  assert.equal(matchDemoKey('later', { key: 'h' }, true), 'match');
  // Back, Skip, Finish later, the primary button and modifiers alone stay the wizard's.
  for (const key of ['Enter', 'ArrowLeft', 'Backspace', 'Escape', 's', 'S', 'Shift', 'Meta', 'Tab', ' '])
    assert.equal(matchDemoKey('reply', { key }, true), 'pass', key);
  // Other shortcuts are not counted as a wrong try.
  assert.equal(matchDemoKey('reply', { key: 'r', metaKey: true }, true), 'pass');
  assert.equal(matchDemoKey(null, { key: '1' }, true), 'pass');
});

test('the palette key is ⌘K on the Mac and Ctrl+K elsewhere', () => {
  assert.equal(matchDemoKey('palette', { key: 'k', metaKey: true }, true), 'match');
  assert.equal(matchDemoKey('palette', { key: 'k', ctrlKey: true }, true), 'pass');
  assert.equal(matchDemoKey('palette', { key: 'k', ctrlKey: true }, false), 'match');
  assert.equal(matchDemoKey('palette', { key: 'k', metaKey: true }, false), 'pass');
  assert.equal(matchDemoKey('palette', { key: 'K', metaKey: true, shiftKey: true }, true), 'pass');
  assert.equal(matchDemoKey('palette', { key: 'k' }, true), 'wrong');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accelOf, accelText } from './accel.ts';

const k = (code: string, m: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });

test('accelerator text in the app notation, modifiers in the Mac order', () => {
  assert.equal(accelText('Control+Alt+D'), '⌃⌥D');
  assert.equal(accelText('Command+Shift+Space'), '⇧⌘Space');
  assert.equal(accelText('Alt+Control+F5'), '⌃⌥F5');
});

test('a key press becomes an accelerator only with a modifier and a usable key', () => {
  assert.equal(accelOf(k('KeyD', { ctrlKey: true, altKey: true }), true), 'Control+Alt+D');
  assert.equal(accelOf(k('Digit5', { metaKey: true }), true), 'Command+5');
  assert.equal(accelOf(k('Digit5', { metaKey: true }), false), 'Super+5');
  assert.equal(accelOf(k('F13', { shiftKey: true }), true), 'Shift+F13');
  assert.equal(accelOf(k('KeyD'), true), null, 'no modifier');
  assert.equal(accelOf(k('AltLeft', { altKey: true }), true), null, 'only a modifier');
  assert.equal(accelOf(k('Slash', { ctrlKey: true }), true), null, 'a symbol key is not offered');
});

// Settings › Voice › Shortcuts: which dictation keys the desktop app takes from the page (dictation.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validToggle, validKey } = require('./dictation.cjs');

test('the hands-free key needs a modifier and one plain key', () => {
  for (const ok of ['Control+Alt+D', 'Command+Shift+Space', 'Alt+F13', 'Super+5']) assert.ok(validToggle(ok), ok);
  for (const bad of ['D', 'Control+Control+D', 'Control+Alt', 'Hyper+D', 'Control+/', 'Control+F25', '', null, 5]) assert.ok(!validToggle(bad), String(bad));
});

test('the hold key is one of the helper keys', () => {
  for (const ok of ['fn', 'key:61', 'hidpp:259', 'hid:0c:cf']) assert.ok(validKey(ok), ok);
  for (const bad of ['key:', 'key:61; rm', 'foo', '', null]) assert.ok(!validKey(bad), String(bad));
});

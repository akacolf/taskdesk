const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nextDevice, firstMic } = require('./micpick.cjs');

const dev = (deviceId, kind = 'audioinput') => ({ deviceId, kind });

test('skips the aliases, outputs and inputs already tried', () => {
  const all = [dev('default'), dev('communications'), dev('spk', 'audiooutput'), dev('usb'), dev('builtin')];
  assert.equal(nextDevice(all, ['usb']).deviceId, 'builtin');
  assert.equal(nextDevice(all, []).deviceId, 'usb');
});

test('nothing left to try', () => {
  assert.equal(nextDevice([dev('default'), dev('usb')], ['usb']), null);
  assert.equal(nextDevice([], []), null);
  assert.equal(nextDevice([dev('')], []), null);
});

// The same cases as web/mics.ts (Settings › Voice › Microphone).
for (const c of JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'mics.cases.json'), 'utf8'))) {
  test(`firstMic: ${c.name}`, () => {
    assert.equal(firstMic(c.order, c.devices.map(([deviceId, label]) => ({ deviceId, label, kind: 'audioinput' }))), c.want);
  });
}

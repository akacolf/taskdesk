// Apple Speech on the Mac the desktop app runs on (applespeech.cjs), with a fake helper in place of
// native/applespeech.swift.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { create, missing, pickLocale } = require('./applespeech.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-applespeech-app-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function fake(script) {
  const bin = path.join(dir, `helper-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(bin, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { platform: 'darwin', release: '25.0.0', env: { TASKDESK_APPLE_SPEECH_BIN: bin }, resourcesPath: dir, home: dir };
}

test('missing: macOS 26 only, and a helper must be there', () => {
  assert.equal(missing({ platform: 'win32', env: {} }), 'mac-only');
  assert.equal(missing({ platform: 'darwin', release: '24.6.0', env: {} }), 'needs-macos-26');
  assert.equal(missing({ platform: 'darwin', release: '25.1.0', env: {}, resourcesPath: dir, home: dir }), 'not-in-build');
  assert.equal(missing(fake('exit 0')), null);
});

test('pickLocale: the language heard first, then the person\'s, in Apple\'s names', () => {
  const av = ['de-DE', 'en-GB', 'en-US', 'fr-FR'];
  assert.equal(pickLocale(av, [undefined, 'de', 'en']), 'de-DE');
  assert.equal(pickLocale(av, ['en', 'de']), 'en-US');
  assert.equal(pickLocale(av, ['it', 'en-GB']), 'en-GB');
  assert.equal(pickLocale(av, ['auto', 'it']), undefined);
});

test('transcribe: prepares the language once, sends the WAV, gives the text', async () => {
  const log = path.join(dir, 'calls.log');
  const o = fake(`echo "$1 $2" >> ${log}
case "$1" in
  available) echo '{"value":"de-DE,en-US"}' ;;
  prepare) echo "{\\"value\\":\\"$2\\"}" ;;
  transcribe) [ -s "$3" ] && echo '{"value":" Hallo Welt "}' ;;
esac`);
  const a = create(o);
  assert.deepEqual(await a.status(), { available: true, why: null, locales: ['de-DE', 'en-US'] });
  assert.deepEqual(await a.transcribe(Buffer.alloc(64, 1), ['de', 'en']), { text: 'Hallo Welt', locale: 'de-DE' });
  await a.transcribe(Buffer.alloc(64, 1), ['de']);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')[0]);
  assert.deepEqual(calls, ['available', 'prepare', 'transcribe', 'transcribe']);
});

test('transcribe: clear errors', async () => {
  await assert.rejects(create(fake(`[ "$1" = available ] && echo '{"value":"fr-FR"}'`)).transcribe(Buffer.alloc(8), ['de']), /does not support your language/);
  await assert.rejects(create(fake(`[ "$1" = available ] && echo '{"value":"de-DE"}' && exit 0; exit 2`)).transcribe(Buffer.alloc(8), ['de']), /does not support this language/);
  await assert.rejects(create({ platform: 'darwin', release: '24.0.0', env: {} }).transcribe(Buffer.alloc(8), ['de']), /needs macOS 26/);
});

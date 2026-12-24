// The default speech engine on a Mac with Apple's speech (#32 of an onboarding): a person who never picked one
// (Automatic) gets Apple Speech, a person's own pick stays, and Automatic falls back when Apple has no model for the
// person's language. A fake helper script stands in for native/applespeech.swift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-dictapple-'));
process.env.HOME = dir;
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SPEECH_MODELS = path.join(dir, 'data', 'speech', 'models');
process.env.TASKDESK_APPLE_SPEECH_ANYOS = '1';
delete process.env.TASKDESK_SECRET_OPENAI_KEY;
delete process.env.TASKDESK_SECRET_OPENROUTER_KEY;
delete process.env.TASKDESK_DICTATION;
const bin = path.join(dir, 'taskdesk-applespeech');
fs.writeFileSync(
  bin,
  `#!/bin/sh
case "$1" in
  available) echo '{"value":"de-DE,en-US"}' ;;
  prepare) echo "{\\"value\\":\\"$2\\"}" ;;
  transcribe) echo '{"value":"Hallo von Apple"}' ;;
  *) exit 1 ;;
esac
`,
  { mode: 0o755 },
);
process.env.TASKDESK_APPLE_SPEECH_BIN = bin;

const { speechRoute, transcribe } = await import('./dictate.ts');
const { setSpeechPrefs } = await import('./speech/prefs.ts');
const { benchWav } = await import('./speech/bench.ts');

test('never picked (Automatic): Apple Speech is the default where it runs', async () => {
  await until('Apple Speech found', () => speechRoute(null).engine === 'apple');
  assert.equal(speechRoute(null).label, 'Apple Speech (on this computer)');
  setSpeechPrefs(null, { languages: ['de'] });
  assert.match(await transcribe(benchWav(2), 'auto', { person: null }), /Hallo von Apple/);
});

test("a person's own pick stays", () => {
  setSpeechPrefs(null, { engine: 'off' });
  assert.equal(speechRoute(null).engine, 'off');
  setSpeechPrefs(null, { engine: 'cloud', cloud: { provider: 'openai' } });
  assert.equal(speechRoute(null).engine, 'none', 'the picked cloud service without a key, not Apple');
  setSpeechPrefs(null, { engine: 'local', model: null });
  assert.equal(speechRoute(null).engine, 'none', 'a local model picked, not Apple');
  setSpeechPrefs(null, { engine: 'auto', cloud: null });
  assert.equal(speechRoute(null).engine, 'apple');
});

test('Automatic without an Apple model for the language: the next engine', async () => {
  setSpeechPrefs(null, { engine: 'auto', languages: ['it'] });
  assert.equal(speechRoute(null, { noApple: true }).engine, 'none');
  await assert.rejects(transcribe(benchWav(2), 'auto', { person: null }), /not set up/);
});

// Apple's on-device speech to text: the locale pick, and how the helper's answers and exit codes are read (a fake
// helper script stands in for native/applespeech.swift).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_APPLE_SPEECH_ANYOS = '1';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-applespeech-test-'));
process.env.TASKDESK_APPLE_SPEECH_BIN = path.join(dir, 'missing');
const apple = await import('./apple.ts');

/** A fake helper; every call is logged to <name>.log. Returns its path and makes it the helper. */
function fake(name: string, body: string): { bin: string; calls: () => string[] } {
  const bin = path.join(dir, name);
  const log = `${bin}.log`;
  fs.writeFileSync(bin, `#!/bin/sh\necho "$*" >> '${log}'\n${body}\n`, { mode: 0o755 });
  process.env.TASKDESK_APPLE_SPEECH_BIN = bin;
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
}

test('appleLocaleFor: exact, same language, auto, unsupported', () => {
  const av = ['de-AT', 'de-DE', 'en-AU', 'en-GB', 'en-US', 'fr-FR'];
  assert.equal(apple.appleLocaleFor(av, 'de-DE', []), 'de-DE');
  assert.equal(apple.appleLocaleFor(av, 'de_at', []), 'de-AT');
  assert.equal(apple.appleLocaleFor(av, 'de', []), 'de-DE');
  assert.equal(apple.appleLocaleFor(av, 'en', []), 'en-US');
  assert.equal(apple.appleLocaleFor(av, 'en-IE', []), 'en-US', 'same language: its usual region first');
  assert.equal(apple.appleLocaleFor(['en-AU', 'en-GB'], 'en-IE', []), 'en-AU', 'else the first one');
  assert.equal(apple.appleLocaleFor(av, 'auto', ['it-IT', 'fr', 'de']), 'fr-FR');
  assert.equal(apple.appleLocaleFor(av, '', ['en-GB']), 'en-GB');
  assert.equal(apple.appleLocaleFor(av, 'auto', ['it-IT']), undefined);
  assert.equal(apple.appleLocaleFor(av, 'it-IT', ['de']), undefined, 'a chosen language that is not supported is not swapped');
  assert.equal(apple.appleLocaleFor([], 'auto', ['de']), undefined);
});

test('no helper: unavailable everywhere', async () => {
  process.env.TASKDESK_APPLE_SPEECH_BIN = path.join(dir, 'missing');
  assert.equal(apple.appleSpeechHelper(), null);
  assert.deepEqual(await apple.appleSpeechLocales(), []);
  assert.deepEqual(await apple.appleSpeechPrepare('de-DE'), { ok: false, code: 'unavailable' });
  await assert.rejects(apple.appleSpeechTranscribe(Buffer.alloc(44), 'de-DE'), /not available/);
});

test('available: the list, kept after a definite answer', async () => {
  const f = fake('avail', `echo '{"value":"de-DE,en-US,de-DE"}'`);
  assert.equal(apple.appleSpeechHelper(), f.bin);
  assert.deepEqual(await apple.appleSpeechLocales(), ['de-DE', 'en-US']);
  assert.deepEqual(await apple.appleSpeechLocales(), ['de-DE', 'en-US']);
  assert.equal(f.calls().length, 1);
});

test('available: exit 3 is kept as [], a failure is asked again', async () => {
  const off = fake('off', 'exit 3');
  assert.deepEqual(await apple.appleSpeechLocales(), []);
  assert.deepEqual(await apple.appleSpeechLocales(), []);
  assert.equal(off.calls().length, 1);
  const bad = fake('bad', 'echo nope >&2; exit 1');
  assert.deepEqual(await apple.appleSpeechLocales(), []);
  assert.deepEqual(await apple.appleSpeechLocales(), []);
  assert.equal(bad.calls().length, 2);
});

test('prepare: exit codes', async () => {
  fake('p2', 'exit 2');
  assert.deepEqual(await apple.appleSpeechPrepare('xx-XX'), { ok: false, code: 'unsupported-locale' });
  fake('p3', 'exit 3');
  assert.deepEqual(await apple.appleSpeechPrepare('de-DE'), { ok: false, code: 'unavailable' });
  fake('p1', 'exit 7');
  assert.deepEqual(await apple.appleSpeechPrepare('de-DE'), { ok: false, code: 'failed' });
  fake('pjunk', 'echo not json');
  assert.deepEqual(await apple.appleSpeechPrepare('de-DE'), { ok: false, code: 'failed' });
});

test('prepare: one at a time, the same locale shares the call, kept once ready', async () => {
  const f = fake(
    'prep',
    `if [ -e '${dir}/prep.busy' ]; then echo overlap >> '${dir}/prep.overlap'; fi
touch '${dir}/prep.busy'; sleep 0.2; rm -f '${dir}/prep.busy'
echo "{\\"value\\":\\"$2\\"}"`,
  );
  const [a, b, c] = await Promise.all([apple.appleSpeechPrepare('de-DE'), apple.appleSpeechPrepare('de-DE'), apple.appleSpeechPrepare('en-US')]);
  assert.deepEqual(a, { ok: true, locale: 'de-DE' });
  assert.deepEqual(b, { ok: true, locale: 'de-DE' });
  assert.deepEqual(c, { ok: true, locale: 'en-US' });
  assert.equal(fs.existsSync(path.join(dir, 'prep.overlap')), false, 'two prepares ran at once');
  assert.deepEqual(await apple.appleSpeechPrepare('de-DE'), { ok: true, locale: 'de-DE' });
  assert.deepEqual(f.calls(), ['prepare de-DE', 'prepare en-US']);
});

test('transcribe: prepares, passes the resolved locale and a private temp file, removes it', async () => {
  const seen = path.join(dir, 'tr.seen');
  const f = fake(
    'tr',
    `case "$1" in
prepare) echo '{"value":"de-DE"}' ;;
transcribe) stat -c %a "$3" 2>/dev/null > '${seen}' || stat -f %Lp "$3" > '${seen}'; echo "$3" >> '${seen}'; cmp -s "$3" '${dir}/tr.wav' && echo '{"value":" Hallo Welt "}' ;;
esac`,
  );
  const wav = Buffer.from('RIFF fake wav');
  fs.writeFileSync(path.join(dir, 'tr.wav'), wav);
  assert.equal(await apple.appleSpeechTranscribe(wav, 'de'), 'Hallo Welt');
  assert.deepEqual(f.calls().map((c) => c.split(' ').slice(0, 2).join(' ')), ['prepare de', 'transcribe de-DE']);
  const [mode, file] = fs.readFileSync(seen, 'utf8').trim().split('\n');
  assert.equal(mode, '600');
  assert.equal(fs.existsSync(file), false, 'the temp file is gone');
});

test('transcribe: errors say why', async () => {
  fake('tr2', `[ "$1" = prepare ] && echo '{"value":"de-DE"}' && exit 0; echo 'the model broke' >&2; exit 1`);
  await assert.rejects(apple.appleSpeechTranscribe(Buffer.alloc(44), 'de-DE'), /failed: the model broke/);
  fake('tr3', 'exit 2');
  await assert.rejects(apple.appleSpeechTranscribe(Buffer.alloc(44), 'xx'), /does not support this language/);
});

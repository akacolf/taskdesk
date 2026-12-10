// The pure rules of server/speech (catalog, prefs, cloud requests, words) and the model store's download (resume,
// checksum) against a fake fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-speech-test-'));
process.env.TASKDESK_DATA = tmp;
process.env.TASKDESK_SPEECH_MODELS = path.join(tmp, 'models');
process.env.HF_HOME = path.join(tmp, 'hf');

const { SPEECH_MODELS, effectiveLanguage, recommend, setupModel, speechModel } = await import('./catalog.ts');
const { prefsOf } = await import('./prefs.ts');
const { cloudRequest, customUrl } = await import('./cloud.ts');
const { removeSpeechFillerWords, makeSpeechTextCorrector } = await import('./words.ts');
const store = await import('./store.ts');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('catalog: every model is pinned (revision, size, sha256) and has languages', () => {
  assert.ok(SPEECH_MODELS.length > 10);
  for (const m of SPEECH_MODELS) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, m.id);
    assert.match(m.sha256, /^[0-9a-f]{64}$/, m.id);
    assert.ok(m.size > 0 && m.languages.length > 0, m.id);
  }
});

test('recommend: one model per role for the languages; none without languages or tier', () => {
  const roles = recommend(SPEECH_MODELS, ['en', 'de'], 'cpu');
  const byRole = [...roles].reduce<Record<string, string>>((o, [id, r]) => ({ ...o, [r]: id }), {});
  assert.ok(byRole.recommended);
  for (const id of roles.keys()) assert.ok(speechModel(id)!.languages.includes('de'));
  assert.equal(new Set(roles.values()).size, roles.size);
  assert.equal(recommend(SPEECH_MODELS, [], 'cpu').size, 0);
  assert.equal(recommend(SPEECH_MODELS, ['en'], undefined).size, 0);
});

test('setupModel: a recommended model that speaks both languages', () => {
  const m = setupModel(SPEECH_MODELS, ['en', 'de'], 'cpu')!;
  assert.ok(m.languages.includes('en') && m.languages.includes('de'));
});

test('effectiveLanguage: the only language, the pick, auto when it detects, else English', () => {
  assert.equal(effectiveLanguage({ languages: ['en'], supportsLanguageDetection: false }, 'de'), 'en');
  assert.equal(effectiveLanguage({ languages: ['en', 'de'], supportsLanguageDetection: false }, 'de'), 'de');
  assert.equal(effectiveLanguage({ languages: ['en', 'de'], supportsLanguageDetection: true }, 'auto'), 'auto');
  assert.equal(effectiveLanguage({ languages: ['de', 'en'], supportsLanguageDetection: false }, 'auto'), 'en');
});

test('prefsOf: defaults, unknown values dropped, a custom address only with http(s)', () => {
  const d = prefsOf(undefined);
  assert.equal(d.engine, 'auto');
  assert.equal(d.filterSilence, true);
  assert.equal(d.removeFillers, true);
  assert.equal(d.cleanup.on, true);
  assert.equal(prefsOf({ engine: 'nope' }).engine, 'auto');
  assert.equal(prefsOf({ cloud: { provider: 'nope' } }).cloud, null);
  assert.equal(prefsOf({ cloud: { provider: 'custom', url: 'file:///etc/passwd' } }).cloud?.url, undefined);
  assert.equal(prefsOf({ cloud: { provider: 'custom', url: 'http://localhost:8000/v1/' } }).cloud?.url, 'http://localhost:8000/v1');
});

test('cloud: each provider gets its own address, key header and fields', () => {
  const wav = Buffer.from('RIFF');
  const oa = cloudRequest({ provider: 'openai' }, 'k', wav, 'de', ['Taskdesk']);
  assert.equal(oa.url, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal((oa.init.headers as Record<string, string>).authorization, 'Bearer k');
  assert.equal((oa.init.body as FormData).get('model'), 'gpt-transcribe');
  assert.equal((oa.init.body as FormData).get('language'), 'de');
  const el = cloudRequest({ provider: 'elevenlabs' }, 'k', wav, 'auto', ['Taskdesk', 'a very long phrase with far too many words in it']);
  assert.equal((el.init.headers as Record<string, string>)['xi-api-key'], 'k');
  assert.deepEqual((el.init.body as FormData).getAll('keyterms'), ['Taskdesk']);
  assert.equal(customUrl('http://localhost:8000'), 'http://localhost:8000/v1/audio/transcriptions');
  assert.equal(customUrl('http://x/v1/audio/transcriptions'), 'http://x/v1/audio/transcriptions');
});

test('words: filler words out, the dictionary spells names', () => {
  assert.equal(removeSpeechFillerWords('Um, I think, uh, we should go.', 'en'), 'I think, we should go.');
  const fix = makeSpeechTextCorrector(['Taskdesk'], [{ term: 'Taskdesk', aliases: ['task desk'] }]);
  assert.equal(fix('Open task desk now'), 'Open Taskdesk now');
});

test('store: downloads with resume, checks the hash, refuses a wrong file', async () => {
  const body = crypto.randomBytes(4096);
  const m = { id: 'test/model', revision: 'r', filename: 'test.gguf', size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') };
  // A half download from before: the next try asks only for the rest.
  fs.mkdirSync(store.MODELS_DIR, { recursive: true });
  fs.writeFileSync(path.join(store.MODELS_DIR, 'test.gguf.part'), body.subarray(0, 1000));
  const ranges: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const range = (init.headers as Record<string, string>).range;
    ranges.push(range ?? '');
    const from = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    return new Response(body.subarray(from), { status: range ? 206 : 200 });
  }) as typeof fetch;
  try {
    assert.equal(store.stateOf(m.id).state, 'downloadable');
    const file = await store.download(m);
    assert.deepEqual(ranges, ['bytes=1000-']);
    assert.ok(store.isReady(m));
    assert.deepEqual(fs.readFileSync(file), body);
    store.remove(m);
    assert.equal(store.isReady(m), false);
    // A file that does not match its checksum is thrown away.
    const bad = { ...m, id: 'test/bad', filename: 'bad.gguf', sha256: '0'.repeat(64) };
    await assert.rejects(store.download(bad), /checksum/);
    assert.equal(fs.existsSync(path.join(store.MODELS_DIR, 'bad.gguf.part')), false);
    assert.match(store.stateOf('test/bad').error ?? '', /checksum/);
  } finally {
    globalThis.fetch = real;
  }
});

test('clean-up without a pick: a cheap model of the main provider', async () => {
  const { mainCleanupModel } = await import('./llm.ts');
  const prov = (id: string, kind: string, models: string[] = []) => ({ id, name: id, kind, models }) as never;
  assert.deepEqual(mainCleanupModel(null, [prov('claude', 'claude')]), { provider: 'claude', model: 'sonnet' });
  assert.deepEqual(mainCleanupModel(null, [prov('or', 'openrouter')], () => 'cheap/model'), { provider: 'or', model: 'cheap/model' });
  assert.deepEqual(mainCleanupModel(null, [prov('ol', 'ollama', ['qwen3'])]), { provider: 'ol', model: 'qwen3' });
  assert.equal(mainCleanupModel(null, [prov('cx', 'codex')]), null);
});

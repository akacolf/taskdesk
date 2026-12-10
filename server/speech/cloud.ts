// Cloud speech to text the person picks in Settings › Voice (like T3 Code's CloudSpeech): OpenAI, OpenRouter (only
// providers that keep no data, `zdr`), xAI, ElevenLabs, or any OpenAI-compatible endpoint the person runs (a
// self-hosted faster-whisper/speaches, LocalAI, vLLM with an open model). The key is the person's own, in the key store
// under the name below (the server's TASKDESK_SECRET_<NAME> works too); never sent back to an app.
import { readKeyFor } from '../providers.ts';
import type { Cloud, CloudProvider } from './prefs.ts';

export const KEY_NAMES: Record<CloudProvider, string> = {
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  xai: 'XAI_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  custom: 'SPEECH_API_KEY',
};
export const DEFAULT_MODELS: Record<CloudProvider, string> = {
  openai: 'gpt-transcribe',
  openrouter: 'openai/whisper-large-v3-turbo',
  xai: 'grok-voice-transcribe-2.0',
  elevenlabs: 'scribe_v3',
  custom: 'whisper-1',
};
export const CLOUD_LABELS: Record<CloudProvider, string> = { openai: 'OpenAI', openrouter: 'OpenRouter', xai: 'xAI', elevenlabs: 'ElevenLabs', custom: 'Custom endpoint' };
const URLS: Record<Exclude<CloudProvider, 'custom'>, string> = {
  openai: 'https://api.openai.com/v1/audio/transcriptions',
  openrouter: 'https://openrouter.ai/api/v1/audio/transcriptions',
  xai: 'https://api.x.ai/v1/stt',
  elevenlabs: 'https://api.elevenlabs.io/v1/speech-to-text',
};

/** The key for a provider: the person's own, else the server's (env, older names too). */
export function cloudKey(provider: CloudProvider, person: string | null | undefined): string | null {
  const name = KEY_NAMES[provider];
  const own = readKeyFor(name, person ?? null);
  if (own) return own;
  const env = process.env[`TASKDESK_SECRET_${name}`]?.trim();
  if (env) return env;
  if (provider === 'openai') return process.env.TASKDESK_SECRET_OPENAI_KEY?.trim() || null;
  if (provider === 'openrouter') return process.env.TASKDESK_SECRET_OPENROUTER_KEY?.trim() || null;
  return null;
}

/** Whether a cloud choice can run now: a key (a custom endpoint may go without), and an address for a custom one. */
export function cloudReady(c: Cloud | null, person: string | null | undefined): boolean {
  if (!c) return false;
  if (c.provider === 'custom') return !!c.url;
  return !!cloudKey(c.provider, person);
}

/** A custom endpoint's transcription address from what the person typed: the base (with or without /v1) or the
 *  whole path. Pure. */
export function customUrl(typed: string): string {
  let base = typed.trim().replace(/\/+$/, '').replace(/\/audio\/transcriptions$/, '');
  if (!/\/v1$/.test(base)) base += '/v1';
  return `${base}/audio/transcriptions`;
}

/** The request for one provider. Pure (tested): the form fields each API takes, the person's words as key terms. */
export function cloudRequest(c: Cloud, key: string | null, wav: Buffer, language: string, words: string[]): { url: string; init: RequestInit } {
  const model = c.model || DEFAULT_MODELS[c.provider];
  const form = new FormData();
  const file = () => form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
  const terms = words.slice(0, 100);
  if (c.provider === 'elevenlabs') {
    form.set('model_id', model);
    if (language !== 'auto') form.set('language_code', language);
    // Scribe takes key terms of up to 50 characters and five words.
    for (const t of terms) if (t.length <= 50 && t.split(/\s+/).length <= 5) form.append('keyterms', t);
    form.set('tag_audio_events', 'false');
    file();
    return { url: URLS.elevenlabs, init: { method: 'POST', headers: key ? { 'xi-api-key': key } : {}, body: form } };
  }
  form.set('model', model);
  if (c.provider === 'xai') {
    if (language !== 'auto') {
      form.set('language', language);
      form.set('format', 'true');
    }
    for (const t of terms) form.append('keyterm', t);
  } else {
    form.set('response_format', 'json');
    if (language !== 'auto') form.set('language', language);
    // The person's words steer the model through the prompt (the field every OpenAI-compatible API knows).
    if (terms.length) form.set('prompt', terms.join(', ').slice(0, 800));
  }
  // xAI ignores options after the file part.
  file();
  const url = c.provider === 'custom' ? customUrl(c.url ?? '') : URLS[c.provider];
  return { url, init: { method: 'POST', headers: key ? { authorization: `Bearer ${key}` } : {}, body: form } };
}

/** Transcribes a WAV with the person's cloud choice. */
export async function cloudTranscribe(c: Cloud, person: string | null | undefined, wav: Buffer, language: string, words: string[]): Promise<string> {
  const key = cloudKey(c.provider, person);
  if (!key && c.provider !== 'custom') throw new Error(`Add your ${CLOUD_LABELS[c.provider]} key in Settings › Voice.`);
  const { url, init } = cloudRequest(c, key, wav, language, words);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`${CLOUD_LABELS[c.provider]} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { text?: string };
  return (body.text ?? '').replace(/\s+/g, ' ').trim();
}

/** OpenRouter's speech-to-text models that keep no data (the model picker for OpenRouter). Cached for 12 h. */
let orModels: { at: number; list: { id: string; name: string }[] } | null = null;
export async function openRouterSpeechModels(): Promise<{ id: string; name: string }[]> {
  if (orModels && Date.now() - orModels.at < 12 * 3600_000) return orModels.list;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models?output_modalities=transcription&zdr=true', { signal: AbortSignal.timeout(15_000) });
    const body = (await res.json()) as { data?: { id: string; name?: string }[] };
    const list = (body.data ?? []).filter((m) => typeof m.id === 'string').map((m) => ({ id: m.id, name: m.name || m.id }));
    if (list.length) orModels = { at: Date.now(), list };
    return list;
  } catch {
    return orModels?.list ?? [];
  }
}

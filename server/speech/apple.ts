// Apple's built-in on-device speech to text on this Mac (macOS 26: SpeechTranscriber + SpeechAnalyzer), as one of
// dictation's transcription engines. Like T3 Code: a small Swift helper does the work (native/applespeech.swift, built
// by scripts/install.sh into ~/.taskdesk/bin/taskdesk-applespeech, in the Mac app's bundle passed as
// TASKDESK_APPLE_SPEECH_BIN by electron/localservice.cjs). Everything stays on the computer.
//   available                 → {"value":"de-DE,en-US,…"}
//   prepare <locale>          → {"value":"<resolved locale>"} (downloads Apple's model once; can take minutes)
//   transcribe <locale> <wav> → {"value":"<text>"}
// Exit codes: 0 ok, 2 unsupported locale, 3 unavailable (older macOS, no model here), anything else failed.
// TASKDESK_APPLE_SPEECH_ANYOS=1 lets the tests run a fake helper on any OS.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isServer } from '../mode.ts';

const PREPARE_TIMEOUT = 10 * 60_000; // the first time downloads Apple's model
const TRANSCRIBE_TIMEOUT = 5 * 60_000;
const AVAILABLE_TIMEOUT = 60_000;

/** The helper's path when it exists and Apple's speech to text can run here (macOS 26 = Darwin 25, Mac mode); else
 *  null. Looked up at each call: install.sh may build it while the service runs. */
export function appleSpeechHelper(): string | null {
  const anyOs = process.env.TASKDESK_APPLE_SPEECH_ANYOS === '1';
  if (!anyOs) {
    if (process.platform !== 'darwin' || isServer()) return null;
    if (Number(os.release().split('.')[0]) < 25) return null;
  }
  const bin = process.env.TASKDESK_APPLE_SPEECH_BIN || path.join(os.homedir(), '.taskdesk', 'bin', 'taskdesk-applespeech');
  try {
    fs.accessSync(bin, fs.constants.X_OK);
    return fs.statSync(bin).isFile() ? bin : null;
  } catch {
    return null;
  }
}

type Run = { code: number | null; value?: string; error: string };

/** Runs the helper; `code` is its exit code (null: killed, e.g. the timeout), `value` the answer of a good run. */
function run(bin: string, args: string[], timeout: number): Promise<Run> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      const why = String(stderr || '').trim().split('\n').pop() || '';
      if (err) {
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
        const code = typeof e.code === 'number' ? e.code : null;
        const error = code === null ? (e.killed || e.signal ? `timed out after ${Math.round(timeout / 1000)} s` : e.message) : why || `exit ${code}`;
        resolve({ code, error });
        return;
      }
      try {
        const v = JSON.parse(String(stdout).trim().split('\n').pop() || '');
        if (v && typeof v.value === 'string') return resolve({ code: 0, value: v.value, error: '' });
      } catch {}
      resolve({ code: 1, error: 'the helper gave no answer' });
    });
  });
}

const localesOf = new Map<string, string[]>();

/** The locales Apple's model supports here (BCP 47, e.g. de-DE). Kept once the helper gave a definite answer (a list,
 *  or "unavailable"); [] when it cannot run. */
export async function appleSpeechLocales(): Promise<string[]> {
  const bin = appleSpeechHelper();
  if (!bin) return [];
  const known = localesOf.get(bin);
  if (known) return known;
  const r = await run(bin, ['available'], AVAILABLE_TIMEOUT);
  if (r.code === 0) {
    const list = [...new Set((r.value ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
    localesOf.set(bin, list);
    return list;
  }
  if (r.code === 3) {
    localesOf.set(bin, []);
    return [];
  }
  return [];
}

export type ApplePrepare = { ok: true; locale: string } | { ok: false; code: 'unsupported-locale' | 'unavailable' | 'failed' };

/** Locales whose model is in place (helper + asked locale → the resolved one). */
const prepared = new Map<string, string>();
/** Running prepares, one per helper + locale; `queue` runs them one after the other. */
const preparing = new Map<string, Promise<ApplePrepare>>();
let queue: Promise<unknown> = Promise.resolve();

/** Makes sure Apple's model for `locale` is on this Mac (the first time downloads it, up to 10 min). One prepare at
 *  a time; a second call for the same locale shares the running one. */
export function appleSpeechPrepare(locale: string): Promise<ApplePrepare> {
  const bin = appleSpeechHelper();
  if (!bin) return Promise.resolve({ ok: false, code: 'unavailable' });
  const key = `${bin}\n${locale}`;
  const done = prepared.get(key);
  if (done) return Promise.resolve({ ok: true, locale: done });
  const running = preparing.get(key);
  if (running) return running;
  const p = queue.then(async (): Promise<ApplePrepare> => {
    const r = await run(bin, ['prepare', locale], PREPARE_TIMEOUT);
    if (r.code === 0 && r.value) {
      prepared.set(key, r.value);
      return { ok: true, locale: r.value };
    }
    if (r.code === 2) return { ok: false, code: 'unsupported-locale' };
    if (r.code === 3) return { ok: false, code: 'unavailable' };
    console.error(`Apple speech: preparing ${locale} failed: ${r.error}`);
    return { ok: false, code: 'failed' };
  });
  preparing.set(key, p);
  queue = p.catch(() => {});
  void p.finally(() => preparing.delete(key));
  return p;
}

const PREPARE_ERRORS = {
  'unsupported-locale': "Apple's speech to text does not support this language",
  unavailable: "Apple's speech to text is not available on this computer (it needs macOS 26)",
  failed: "Apple's speech model could not be downloaded",
} as const;

/** The text of a 16-bit 16 kHz mono WAV in `locale`, made on this Mac. Prepares the locale first when needed. Throws an
 *  Error with the reason when it fails. */
export async function appleSpeechTranscribe(wav: Buffer, locale: string): Promise<string> {
  const bin = appleSpeechHelper();
  if (!bin) throw new Error(PREPARE_ERRORS.unavailable);
  const ready = await appleSpeechPrepare(locale);
  if (!ready.ok) throw new Error(PREPARE_ERRORS[ready.code]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-applespeech-'));
  const file = path.join(dir, 'audio.wav');
  try {
    fs.writeFileSync(file, wav, { mode: 0o600 });
    const r = await run(bin, ['transcribe', ready.locale, file], TRANSCRIBE_TIMEOUT);
    if (r.code === 0) return (r.value ?? '').trim();
    if (r.code === 2) throw new Error(PREPARE_ERRORS['unsupported-locale']);
    if (r.code === 3) throw new Error(PREPARE_ERRORS.unavailable);
    throw new Error(`Apple's speech to text failed: ${r.error}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const norm = (id: string) => id.trim().replace(/_/g, '-').toLowerCase();
const langOf = (id: string) => norm(id).split('-')[0];
/** The usual region of a language when only the language is asked for ("en" → en-US). */
const HOME_REGION: Record<string, string> = { en: 'us', zh: 'cn', pt: 'br', ar: 'sa', ko: 'kr', ja: 'jp', sv: 'se', da: 'dk', nb: 'no', uk: 'ua', he: 'il', el: 'gr', cs: 'cz', hi: 'in' };

/** The entry of `available` for one wanted locale: the same locale, else the same language (its usual region first). */
function matchOne(available: string[], wanted: string): string | undefined {
  const w = norm(wanted);
  if (!w) return undefined;
  const exact = available.find((a) => norm(a) === w);
  if (exact) return exact;
  const lang = langOf(w);
  const same = available.filter((a) => langOf(a) === lang);
  if (!same.length) return undefined;
  const region = HOME_REGION[lang] ?? lang;
  return same.find((a) => norm(a) === `${lang}-${region}`) ?? same[0];
}

/** Which of the supported locales to use. `preference`: a locale ("de-DE", "de") or "auto"/"" for the first of
 *  `fallbacks` (e.g. the person's languages) that is supported. A preference that is not supported gives undefined. */
export function appleLocaleFor(available: string[], preference: string, fallbacks: string[]): string | undefined {
  const pref = (preference ?? '').trim();
  if (pref && pref.toLowerCase() !== 'auto') return matchOne(available, pref);
  for (const f of fallbacks) {
    const hit = matchOne(available, f);
    if (hit) return hit;
  }
  return undefined;
}

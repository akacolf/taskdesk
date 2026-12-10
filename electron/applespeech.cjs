// Apple's built-in speech to text on the Mac the desktop app runs on, also when Taskdesk itself runs on a server
// (Settings › Voice › "On this Mac: Apple Speech"). The audio stays on this Mac; only the text goes to Taskdesk (its
// dictionary, filler words and clean-up, POST /api/dictate/cleanup with `finish`). The same Swift helper as the Mac's
// own service uses (native/applespeech.swift, server/speech/apple.ts): in the app's bundle
// (Resources/service/bin/taskdesk-applespeech) or built by install.sh (~/.taskdesk/bin/taskdesk-applespeech). macOS 26.
// The choice is this Mac's own (~/.taskdesk/dictation.json `speech: "apple"`), like the iPhone's Speech to text.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PREPARE_TIMEOUT = 10 * 60_000; // the first time in a language downloads Apple's model
const TRANSCRIBE_TIMEOUT = 2 * 60_000;

/** Where the helper may be, the app's own first. */
function candidates({ resourcesPath = process.resourcesPath, home = os.homedir(), env = process.env } = {}) {
  return [env.TASKDESK_APPLE_SPEECH_BIN, resourcesPath && path.join(resourcesPath, 'service', 'bin', 'taskdesk-applespeech'), path.join(home, '.taskdesk', 'bin', 'taskdesk-applespeech')].filter(Boolean);
}

/** Why Apple's speech to text cannot run on this computer, or null when it can. */
function missing({ platform = process.platform, release = os.release(), exists = isExe, ...o } = {}) {
  if (platform !== 'darwin' && o.env?.TASKDESK_APPLE_SPEECH_ANYOS !== '1') return 'mac-only';
  if (platform === 'darwin' && Number(String(release).split('.')[0]) < 25) return 'needs-macos-26';
  return candidates(o).some(exists) ? null : 'not-in-build';
}

function isExe(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function helper(o = {}) {
  return missing(o) ? null : candidates(o).find(o.exists || isExe) || null;
}

/** Runs the helper: {code, value, error}; code null = killed (timeout). */
function run(bin, args, timeout) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      const why = String(stderr || '').trim().split('\n').pop() || '';
      if (err) {
        const code = typeof err.code === 'number' ? err.code : null;
        return resolve({ code, error: code === null ? `timed out after ${Math.round(timeout / 1000)} s` : why || `exit ${code}` });
      }
      try {
        const v = JSON.parse(String(stdout).trim().split('\n').pop() || '');
        if (v && typeof v.value === 'string') return resolve({ code: 0, value: v.value, error: '' });
      } catch {}
      resolve({ code: 1, error: 'the helper gave no answer' });
    });
  });
}

const norm = (id) => String(id || '').trim().replace(/_/g, '-').toLowerCase();
const langOf = (id) => norm(id).split('-')[0];
const HOME_REGION = { en: 'us', zh: 'cn', pt: 'br', ar: 'sa', ko: 'kr', ja: 'jp', sv: 'se', da: 'dk', nb: 'no', uk: 'ua', he: 'il', el: 'gr', cs: 'cz', hi: 'in' };

/** The first of `wanted` (locales or languages, in order) that Apple supports here, as Apple names it. Same rule as
 *  appleLocaleFor in server/speech/apple.ts: the exact locale, else the language in its usual region. */
function pickLocale(available, wanted) {
  for (const w of wanted) {
    const n = norm(w);
    if (!n || n === 'auto') continue;
    const exact = available.find((a) => norm(a) === n);
    if (exact) return exact;
    const lang = langOf(n);
    const same = available.filter((a) => langOf(a) === lang);
    if (same.length) return same.find((a) => norm(a) === `${lang}-${HOME_REGION[lang] ?? lang}`) ?? same[0];
  }
  return undefined;
}

function create(o = {}) {
  let locales = null;
  const prepared = new Map();
  let queue = Promise.resolve();

  async function available() {
    const bin = helper(o);
    if (!bin) return [];
    if (locales) return locales;
    const r = await run(bin, ['available'], 60_000);
    if (r.code === 0) locales = [...new Set(String(r.value).split(',').map((s) => s.trim()).filter(Boolean))];
    else if (r.code === 3) locales = [];
    return locales ?? [];
  }

  /** {available, why, locales}: for Settings › Voice. */
  async function status() {
    const why = missing(o);
    return { available: !why, why, locales: why ? [] : await available() };
  }

  /** Apple's model for `locale` is on this Mac (the first time downloads it). One at a time. */
  function prepare(bin, locale) {
    if (prepared.has(locale)) return Promise.resolve(prepared.get(locale));
    const p = queue.then(async () => {
      const r = await run(bin, ['prepare', locale], PREPARE_TIMEOUT);
      if (r.code === 0 && r.value) {
        prepared.set(locale, r.value);
        return r.value;
      }
      if (r.code === 2) throw new Error("Apple's speech to text does not support this language");
      if (r.code === 3) throw new Error("Apple's speech to text is not available on this Mac (it needs macOS 26)");
      throw new Error(`Apple's speech model could not be downloaded: ${r.error}`);
    });
    queue = p.catch(() => {});
    return p;
  }

  /** The text of a 16-bit mono WAV. `wanted`: languages in order (the one heard first, then the person's). */
  async function transcribe(wav, wanted) {
    const bin = helper(o);
    if (!bin) throw new Error("Apple's speech to text is not available on this Mac (it needs macOS 26)");
    const locale = pickLocale(await available(), wanted);
    if (!locale) throw new Error("Apple's speech to text does not support your language");
    const ready = await prepare(bin, locale);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-applespeech-'));
    const file = path.join(dir, 'audio.wav');
    try {
      fs.writeFileSync(file, wav, { mode: 0o600 });
      const r = await run(bin, ['transcribe', ready, file], TRANSCRIBE_TIMEOUT);
      if (r.code === 0) return { text: String(r.value).trim(), locale: ready };
      throw new Error(`Apple's speech to text failed: ${r.error}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  return { status, transcribe };
}

module.exports = { create, missing, pickLocale, candidates };

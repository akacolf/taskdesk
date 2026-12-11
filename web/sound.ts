// The sound when a task newly lands in Needs you (Settings › Behavior › "Sound when a task needs you", this device, on
// by default). Built-in sounds are made with Web Audio (no sound files in the repo); shared sounds are audio files
// anyone on this Taskdesk added once (server/sounds.ts), so everyone here can pick them. Which sound plays is this
// device's choice. The desktop app may play any time (Electron needs no click first); a browser only after the person
// clicked or typed in the page once, so the context is made, or resumed, at the first gesture.
import { plainApi, type SharedSound } from "./api.ts";
import { t } from "./i18n.ts";

export const SOUND_OFF_KEY = "needsYouSoundOff";
const PICK_KEY = "needsYouSound";
/** Largest shared sound file (bytes), as the server allows (server/sounds.ts). */
export const OWN_MAX = 1_000_000;

export type SoundChoice = { id: string; name: string; own: boolean; mine?: boolean; removable?: boolean };

type Tone = { freq: number; at: number; dur: number; type?: OscillatorType; to?: number; vol?: number };

// Each built-in: tones with a quick attack and a soft decay (`to`: the pitch it glides to).
const BUILTIN: { id: string; name: string; tones: Tone[] }[] = [
  {
    id: "chime",
    name: "Chime", // i18n-ignore: SoundPick shows the built-in names translated
    tones: [
      { freq: 659.25, at: 0, dur: 0.6 },
      { freq: 880, at: 0.12, dur: 0.6 },
    ],
  },
  { id: "pop", name: "Pop", tones: [{ freq: 880, to: 330, at: 0, dur: 0.12, vol: 0.35 }] },
  {
    id: "ding",
    name: "Ding", // i18n-ignore
    tones: [
      { freq: 1318.5, at: 0, dur: 1.1, type: "triangle" },
      { freq: 2637, at: 0, dur: 0.5, vol: 0.05 },
    ],
  },
  {
    id: "marimba",
    name: "Marimba", // i18n-ignore
    tones: [
      { freq: 523.25, at: 0, dur: 0.3 },
      { freq: 2093, at: 0, dur: 0.08, vol: 0.06 },
      { freq: 783.99, at: 0.14, dur: 0.35 },
      { freq: 3136, at: 0.14, dur: 0.08, vol: 0.06 },
    ],
  },
  {
    id: "arpeggio",
    name: "Arpeggio", // i18n-ignore
    tones: [
      { freq: 523.25, at: 0, dur: 0.35, type: "triangle" },
      { freq: 659.25, at: 0.09, dur: 0.35, type: "triangle" },
      { freq: 783.99, at: 0.18, dur: 0.35, type: "triangle" },
      { freq: 1046.5, at: 0.27, dur: 0.6, type: "triangle" },
    ],
  },
  {
    id: "knock",
    name: "Knock", // i18n-ignore
    tones: [
      { freq: 220, to: 120, at: 0, dur: 0.09, vol: 0.5 },
      { freq: 220, to: 120, at: 0.16, dur: 0.09, vol: 0.5 },
    ],
  },
];

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

// A browser lets audio start only after a gesture: wake the context on the first one, so a later sound plays.
// Not in the desktop app: it plays without a gesture, and on Macs whose audio device is also an input (a VM's virtual
// audio device, some headsets) opening AudioContext makes macOS ask for the microphone unasked (#1374). On macOS the
// desktop app plays sounds via afplay in the main process (`taskdeskApp.playSound`) and never opens AudioContext here.
const desktopApp = typeof window !== "undefined" && !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp;
if (typeof window !== "undefined" && !desktopApp) {
  const wake = () => {
    if (context()?.state === "running") for (const k of ["pointerdown", "keydown"]) window.removeEventListener(k, wake, true);
  };
  for (const k of ["pointerdown", "keydown"]) window.addEventListener(k, wake, true);
}

type DesktopSoundApp = { playSound?: (bytes: ArrayBuffer) => Promise<boolean> };
function nativePlaySound(): ((bytes: ArrayBuffer) => Promise<boolean>) | null {
  if (typeof window === "undefined") return null;
  const fn = (window as Window & { taskdeskApp?: DesktopSoundApp }).taskdeskApp?.playSound;
  return typeof fn === "function" ? fn : null;
}

/** Synthesize built-in tones into a 16-bit mono PCM WAV buffer without opening a Web Audio AudioContext. */
export function tonesToWav(tones: Tone[], sampleRate = 44100): ArrayBuffer {
  const totalSec = Math.max(0, ...tones.map((t) => t.at + t.dur)) + 0.05;
  const totalSamples = Math.max(1, Math.ceil(totalSec * sampleRate));
  const mix = new Float32Array(totalSamples);
  for (const t of tones) {
    const vol = t.vol ?? 0.25;
    const i0 = Math.max(0, Math.round(t.at * sampleRate));
    const len = Math.max(1, Math.round(t.dur * sampleRate));
    const attack = Math.min(0.012, t.dur);
    const decay = Math.max(0.001, t.dur - attack);
    const ratio = t.to ? t.to / t.freq : 1;
    let phase = 0;
    for (let i = 0; i < len && i0 + i < totalSamples; i++) {
      const sec = i / sampleRate;
      const freq = t.to ? t.freq * Math.pow(ratio, sec / t.dur) : t.freq;
      phase += (2 * Math.PI * freq) / sampleRate;
      const wave = t.type === "triangle" ? (2 / Math.PI) * Math.asin(Math.sin(phase)) : Math.sin(phase);
      const env = sec < attack ? 0.0001 * Math.pow(vol / 0.0001, sec / Math.max(0.0001, attack)) : vol * Math.pow(0.0001 / vol, (sec - attack) / decay);
      mix[i0 + i] += wave * env;
    }
  }
  const dataBytes = totalSamples * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  str(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < totalSamples; i++) {
    const s = Math.max(-1, Math.min(1, mix[i]));
    view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return out;
}

const builtinWavs = new Map<string, ArrayBuffer>();
function builtinWav(b: { id: string; tones: Tone[] }): ArrayBuffer {
  let wav = builtinWavs.get(b.id);
  if (!wav) {
    wav = tonesToWav(b.tones);
    builtinWavs.set(b.id, wav);
  }
  return wav;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let shared: SharedSound[] = [];

/** Load the shared sounds of this Taskdesk (Settings shows them; the picked one plays from the server). */
export async function loadSharedSounds(): Promise<SharedSound[]> {
  try {
    shared = await plainApi.sounds();
  } catch {
    // an older service without shared sounds: only the built-ins
  }
  return shared;
}

/** Every sound to pick from: the built-ins, then the shared ones. */
export function soundChoices(): SoundChoice[] {
  return [...BUILTIN.map((b) => ({ id: b.id, name: b.name, own: false })), ...shared.map((s) => ({ id: s.id, name: s.name, own: true, mine: s.mine, removable: s.removable }))];
}

/** The picked sound: a built-in, or a shared one (its list may not be loaded yet); else the chime. */
export function pickedSound(): string {
  const id = storage()?.getItem(PICK_KEY) ?? "";
  return BUILTIN.some((b) => b.id === id) || /^s-[a-z0-9]+$/.test(id) ? id : "chime";
}

export function pickSound(id: string) {
  storage()?.setItem(PICK_KEY, id);
}

/** Share a sound file with everyone on this Taskdesk; it becomes this device's pick. Throws with a reason to show. */
export async function addOwnSound(file: File): Promise<SharedSound> {
  if (file.size > OWN_MAX) throw new Error(t("That file is {size} KB; a sound can be at most {max} KB.", { size: Math.round(file.size / 1000), max: OWN_MAX / 1000 }));
  // Only what this browser can play. Use OfflineAudioContext when available so checking an uploaded file never opens
  // hardware audio (and cannot trigger macOS's microphone prompt).
  const decoder = typeof OfflineAudioContext !== "undefined" ? new OfflineAudioContext(1, 1, 44100) : nativePlaySound() ? null : context();
  if (decoder) {
    try {
      await decoder.decodeAudioData(await file.arrayBuffer());
    } catch {
      throw new Error(t("That file is not a sound this app can play (try MP3, WAV or M4A)."));
    }
  }
  const sound = await plainApi.addSound(file);
  shared = [...shared, sound];
  pickSound(sound.id);
  return sound;
}

export async function removeOwnSound(id: string) {
  await plainApi.removeSound(id);
  shared = shared.filter((s) => s.id !== id);
  buffers.delete(id);
  rawSounds.delete(id);
  if (storage()?.getItem(PICK_KEY) === id) pickSound("chime");
}

const buffers = new Map<string, Promise<AudioBuffer>>();
const rawSounds = new Map<string, Promise<ArrayBuffer>>();

function playTones(c: AudioContext, tones: Tone[]) {
  const t0 = c.currentTime + 0.02;
  for (const t of tones) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = t.type ?? "sine";
    const start = t0 + t.at;
    osc.frequency.setValueAtTime(t.freq, start);
    if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, start + t.dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(t.vol ?? 0.25, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + t.dur);
    osc.connect(gain).connect(c.destination);
    osc.start(start);
    osc.stop(start + t.dur + 0.05);
  }
}

/** Play one sound now (a preview in Settings, or the Needs you sound). */
export function playSound(id: string) {
  const native = nativePlaySound();
  if (native) {
    const b = BUILTIN.find((x) => x.id === id);
    if (b) {
      void native(builtinWav(b)).catch(() => {});
      return;
    }
    let raw = rawSounds.get(id);
    if (!raw) {
      raw = plainApi.soundBytes(id);
      rawSounds.set(id, raw);
    }
    void raw
      .then(
        (bytes) =>
          native(bytes).then((ok) => {
            if (!ok) void native(builtinWav(BUILTIN[0])).catch(() => {});
          }),
        () => {
          rawSounds.delete(id);
          void native(builtinWav(BUILTIN[0])).catch(() => {});
        },
      )
      .catch(() => {});
    return;
  }
  const c = context();
  if (!c) return;
  const b = BUILTIN.find((x) => x.id === id);
  if (b) return playTones(c, b.tones);
  let buf = buffers.get(id);
  if (!buf) {
    buf = plainApi.soundBytes(id).then((bytes) => c.decodeAudioData(bytes));
    buffers.set(id, buf);
  }
  void buf.then(
    (audio) => {
      const src = c.createBufferSource();
      src.buffer = audio;
      src.connect(c.destination);
      src.start();
    },
    // Gone (removed by its owner) or unreadable: the chime instead, and try again next time.
    () => {
      buffers.delete(id);
      playTones(c, BUILTIN[0].tones);
    },
  );
}

let last = 0;

/** The Needs you sound: the picked one, at most once every 2 s, so a burst of tasks gives one sound. */
export function chime() {
  const now = Date.now();
  if (now - last < 2000) return;
  last = now;
  playSound(pickedSound());
}

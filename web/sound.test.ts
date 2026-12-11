import assert from "node:assert/strict";
import { test } from "node:test";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
};
const { pickedSound, pickSound, soundChoices, tonesToWav, playSound } = await import("./sound.ts");

test("the picked sound: a built-in or a shared id, else the chime", () => {
  assert.equal(pickedSound(), "chime");
  pickSound("marimba");
  assert.equal(pickedSound(), "marimba");
  pickSound("s-mxgam55gab12");
  assert.equal(pickedSound(), "s-mxgam55gab12");
  pickSound("nope");
  assert.equal(pickedSound(), "chime");
});

test("the built-ins come first, Chime the default", () => {
  assert.deepEqual(soundChoices().map((c) => c.id).slice(0, 2), ["chime", "pop"]);
});

test("tonesToWav synthesizes a valid 16-bit mono PCM WAV buffer", () => {
  const wav = tonesToWav([{ freq: 440, at: 0, dur: 0.1 }], 16000);
  const bytes = Buffer.from(wav);
  assert.equal(bytes.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString("latin1"), "WAVE");
  assert.ok(bytes.length > 44);
  // Contains non-zero audio samples.
  let peak = 0;
  const view = new DataView(wav);
  for (let off = 44; off + 2 <= wav.byteLength; off += 2) peak = Math.max(peak, Math.abs(view.getInt16(off, true)));
  assert.ok(peak > 1000, `expected audible peak, got ${peak}`);
});

test("Mac desktop app plays built-in sounds via taskdeskApp.playSound without opening AudioContext (#1374)", () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
  let audioCtxCreated = false;
  const played: ArrayBuffer[] = [];
  (globalThis as { AudioContext?: unknown }).AudioContext = class {
    constructor() {
      audioCtxCreated = true;
    }
  };
  (globalThis as { window?: unknown }).window = {
    taskdeskApp: {
      playSound: async (bytes: ArrayBuffer) => {
        played.push(bytes);
        return true;
      },
    },
  };
  try {
    playSound("chime");
    assert.equal(audioCtxCreated, false);
    assert.equal(played.length, 1);
    const header = Buffer.from(played[0]).subarray(0, 12).toString("latin1");
    assert.ok(header.startsWith("RIFF") && header.endsWith("WAVE"));
  } finally {
    (globalThis as { window?: unknown }).window = origWindow;
    (globalThis as { AudioContext?: unknown }).AudioContext = origAudioContext;
  }
});

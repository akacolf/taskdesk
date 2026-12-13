import assert from "node:assert/strict";
import { test } from "node:test";

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
};
const { pickedSound, pickSound, playSound, soundChoices } = await import("./sound.ts");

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

test("playSound skips AudioContext when desktopApp.canPlaySound returns false or rejects", async () => {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevAudio = (globalThis as { AudioContext?: unknown }).AudioContext;
  let created = 0;
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    constructor() {
      created++;
    }
    resume() {
      return Promise.resolve();
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(n: unknown) {
          return n;
        },
        start() {},
        stop() {},
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(n: unknown) {
          return n;
        },
      };
    }
  }
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  try {
    (globalThis as { window?: unknown }).window = { taskdeskApp: { canPlaySound: async () => false } };
    playSound("pop");
    await flush();
    assert.equal(created, 0);

    (globalThis as { window?: unknown }).window = { taskdeskApp: { canPlaySound: async () => Promise.reject(new Error("ipc failed")) } };
    playSound("pop");
    await flush();
    assert.equal(created, 0);

    (globalThis as { window?: unknown }).window = { taskdeskApp: { canPlaySound: async () => true } };
    playSound("pop");
    await flush();
    assert.equal(created, 1);
  } finally {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevAudio === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext;
    else (globalThis as { AudioContext?: unknown }).AudioContext = prevAudio;
  }
});

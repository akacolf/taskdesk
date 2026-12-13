// macOS notification sound guard (#1374): on Macs whose default audio output device also exposes input channels
// (a VM's Apple Virtual Sound Device, USB audio interfaces, some headsets), opening any audio output from Taskdesk
// or its process tree triggers macOS TCC's kTCCServiceMicrophone prompt when microphone permission is not-determined.
// Only allow in-app audio playback when microphone access is already decided (granted/denied/restricted) or the
// default output device has no input channels.
const { execFile } = require('node:child_process');

const DECIDED = new Set(['granted', 'denied', 'restricted']);

/** Whether macOS TCC has already decided microphone access (so opening audio cannot trigger a permission prompt). */
function micStatusDecided(status) {
  return DECIDED.has(String(status || ''));
}

function collectItems(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectItems(item, out);
    return;
  }
  out.push(node);
  if (Array.isArray(node._items)) collectItems(node._items, out);
}

/**
 * Inspect `system_profiler SPAudioDataType -json` output and report whether the default output device has input
 * channels. Returns `false` when the default output is output-only, `true` when it has input channels (duplex),
 * or `null` when no default output device can be determined (callers should fail closed).
 */
function defaultOutputHasInput(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!data || !Array.isArray(data.SPAudioDataType)) return null;
  const items = [];
  collectItems(data.SPAudioDataType, items);
  const defaults = items.filter((d) => d && d.coreaudio_default_audio_output_device === 'spaudio_yes');
  if (!defaults.length) return null;
  return defaults.some((d) => Number(d.coreaudio_device_input) > 0);
}

/**
 * Create a cached macOS guard that checks whether playing audio output is safe without prompting for the microphone.
 * Fails closed (`false`) if the audio device query errors, times out, or finds no default output device.
 */
function createSoundGuard({
  platform = process.platform,
  micStatus = () => 'not-determined',
  exec = execFile,
  bin = '/usr/sbin/system_profiler',
  cacheMs = 5_000,
  timeout = 3_000,
  now = Date.now,
} = {}) {
  let cached = null;
  let cachedAt = 0;
  let inflight = null;

  return function canPlaySound() {
    if (platform !== 'darwin') return Promise.resolve(true);
    let status;
    try {
      status = micStatus();
    } catch {
      status = 'unknown';
    }
    if (micStatusDecided(status)) return Promise.resolve(true);

    const t = now();
    if (cached !== null && t - cachedAt < cacheMs) return Promise.resolve(cached);
    if (inflight) return inflight;

    let settled = false;
    let current = null;
    const p = new Promise((resolve) => {
      const done = (ok) => {
        if (settled) return;
        settled = true;
        cached = ok;
        cachedAt = now();
        if (inflight === current) inflight = null;
        resolve(ok);
      };
      try {
        exec(bin, ['SPAudioDataType', '-json'], { timeout, maxBuffer: 1024 * 1024 }, (err, stdout) => {
          if (err) return done(false);
          done(defaultOutputHasInput(String(stdout || '')) === false);
        });
      } catch {
        done(false);
      }
    });
    current = p;
    if (!settled) inflight = p;
    return p;
  };
}

module.exports = { micStatusDecided, defaultOutputHasInput, createSoundGuard };

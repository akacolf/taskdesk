// Notification sounds on macOS (web/sound.ts): played through /usr/bin/afplay instead of Chromium's Web Audio
// AudioContext. On Macs whose audio device is also an input (a VM's virtual audio device, some headsets), opening
// AudioContext in Electron makes macOS prompt for Microphone access unasked (#1374). afplay opens output only.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_BYTES = 1_000_000;
let seq = 0;

/** Sniff the audio container from the first bytes (same formats as server/sounds.ts), so afplay gets a matching extension. */
function audioExt(b) {
  if (!Buffer.isBuffer(b) || b.length < 12) return null;
  const ascii = (from, to) => b.subarray(from, to).toString('latin1');
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  if (ascii(4, 8) === 'ftyp') return 'm4a';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  return null;
}

/** Normalize an ArrayBuffer, TypedArray or Buffer from IPC into a bounded Buffer, or null if empty/oversize/invalid. */
function toBuffer(bytes) {
  let buf = null;
  if (Buffer.isBuffer(bytes)) buf = bytes;
  else if (bytes instanceof ArrayBuffer) buf = Buffer.from(bytes);
  else if (ArrayBuffer.isView(bytes)) buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!buf || buf.length < 12 || buf.length > MAX_BYTES) return null;
  return buf;
}

/** Play an audio buffer via afplay and remove the temporary file when done. Resolves true if playback succeeded. */
function playBuffer(bytes, { exec = execFile, tmpDir = os.tmpdir(), bin = '/usr/bin/afplay', timeout = 15_000 } = {}) {
  const buf = toBuffer(bytes);
  const ext = buf ? audioExt(buf) : null;
  if (!buf || !ext) return Promise.resolve(false);
  const file = path.join(tmpDir, `taskdesk-sound-${process.pid}-${++seq}.${ext}`);
  try {
    fs.writeFileSync(file, buf, { mode: 0o600 });
  } catch {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const cleanup = () => {
      try {
        fs.rmSync(file, { force: true });
      } catch {}
    };
    try {
      exec(bin, [file], { timeout }, (err) => {
        cleanup();
        resolve(!err);
      });
    } catch {
      cleanup();
      resolve(false);
    }
  });
}

module.exports = { MAX_BYTES, audioExt, toBuffer, playBuffer };

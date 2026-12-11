const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MAX_BYTES, audioExt, toBuffer, playBuffer } = require('./sound.cjs');

const WAV = Buffer.concat([Buffer.from('RIFF\x24\x00\x00\x00WAVE', 'latin1'), Buffer.alloc(32)]);
const MP3 = Buffer.concat([Buffer.from('ID3\x03\x00', 'latin1'), Buffer.alloc(16)]);
const M4A = Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypM4A ', 'latin1'), Buffer.alloc(16)]);
const OGG = Buffer.concat([Buffer.from('OggS\x00\x02', 'latin1'), Buffer.alloc(16)]);

test('audioExt recognizes supported audio containers and rejects garbage', () => {
  assert.equal(audioExt(WAV), 'wav');
  assert.equal(audioExt(MP3), 'mp3');
  assert.equal(audioExt(M4A), 'm4a');
  assert.equal(audioExt(OGG), 'ogg');
  assert.equal(audioExt(Buffer.from('not audio at all')), null);
  assert.equal(audioExt(Buffer.from('RIFF')), null);
});

test('toBuffer accepts ArrayBuffer, Uint8Array, and Buffer within MAX_BYTES', () => {
  assert.equal(toBuffer(WAV)?.length, WAV.length);
  assert.equal(toBuffer(new Uint8Array(WAV))?.length, WAV.length);
  assert.equal(toBuffer(WAV.buffer.slice(WAV.byteOffset, WAV.byteOffset + WAV.byteLength))?.length, WAV.length);
  assert.equal(toBuffer(Buffer.alloc(4)), null);
  assert.equal(toBuffer(Buffer.alloc(MAX_BYTES + 1)), null);
  assert.equal(toBuffer('nope'), null);
});

test('playBuffer writes temp file, invokes afplay, and cleans up after playback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sound-test-'));
  try {
    let seenBin = null;
    let seenFile = null;
    let seenBytes = null;
    const ok = await playBuffer(WAV, {
      tmpDir: dir,
      exec: (bin, args, _opts, cb) => {
        seenBin = bin;
        seenFile = args[0];
        seenBytes = fs.readFileSync(seenFile);
        cb(null);
      },
    });
    assert.equal(ok, true);
    assert.equal(seenBin, '/usr/bin/afplay');
    assert.ok(seenFile.endsWith('.wav'));
    assert.deepEqual(seenBytes, WAV);
    assert.equal(fs.existsSync(seenFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('playBuffer returns false and still cleans up when afplay fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sound-test-'));
  try {
    let seenFile = null;
    const ok = await playBuffer(OGG, {
      tmpDir: dir,
      exec: (_bin, args, _opts, cb) => {
        seenFile = args[0];
        cb(new Error('unsupported'));
      },
    });
    assert.equal(ok, false);
    assert.ok(seenFile.endsWith('.ogg'));
    assert.equal(fs.existsSync(seenFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('playBuffer rejects invalid bytes without spawning afplay', async () => {
  let called = false;
  const ok = await playBuffer(Buffer.from('hello world!!'), {
    exec: () => {
      called = true;
    },
  });
  assert.equal(ok, false);
  assert.equal(called, false);
});

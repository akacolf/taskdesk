const test = require('node:test');
const assert = require('node:assert/strict');
const { micStatusDecided, defaultOutputHasInput, createSoundGuard } = require('./sound.cjs');

const OUTPUT_ONLY_JSON = JSON.stringify({
  SPAudioDataType: [
    {
      _name: 'coreaudio_device',
      _items: [
        {
          _name: 'Built-in Microphone',
          coreaudio_default_audio_input_device: 'spaudio_yes',
          coreaudio_device_input: 2,
        },
        {
          _name: 'Built-in Output',
          coreaudio_default_audio_output_device: 'spaudio_yes',
          coreaudio_device_output: 2,
        },
      ],
    },
  ],
});

const DUPLEX_VM_JSON = JSON.stringify({
  SPAudioDataType: [
    {
      _name: 'coreaudio_device',
      _items: [
        {
          _name: 'Apple Virtual Sound Device',
          coreaudio_default_audio_input_device: 'spaudio_yes',
          coreaudio_default_audio_output_device: 'spaudio_yes',
          coreaudio_device_input: 2,
          coreaudio_device_output: 2,
        },
      ],
    },
  ],
});

test('micStatusDecided treats granted, denied, and restricted as decided, and not-determined/unknown as undecided', () => {
  assert.equal(micStatusDecided('granted'), true);
  assert.equal(micStatusDecided('denied'), true);
  assert.equal(micStatusDecided('restricted'), true);
  assert.equal(micStatusDecided('not-determined'), false);
  assert.equal(micStatusDecided('unknown'), false);
  assert.equal(micStatusDecided(''), false);
  assert.equal(micStatusDecided(undefined), false);
});

test('defaultOutputHasInput distinguishes output-only, duplex, and missing/invalid data', () => {
  assert.equal(defaultOutputHasInput(OUTPUT_ONLY_JSON), false);
  assert.equal(defaultOutputHasInput(DUPLEX_VM_JSON), true);
  assert.equal(
    defaultOutputHasInput({
      SPAudioDataType: [{ _items: [{ coreaudio_default_audio_output_device: 'spaudio_yes', coreaudio_device_input: '2' }] }],
    }),
    true,
  );
  assert.equal(
    defaultOutputHasInput({
      SPAudioDataType: [{ _items: [{ coreaudio_default_audio_output_device: 'spaudio_yes', coreaudio_device_input: 0 }] }],
    }),
    false,
  );
  // No default output device -> unknown (null) so callers fail closed.
  assert.equal(defaultOutputHasInput(JSON.stringify({ SPAudioDataType: [{ _items: [] }] })), null);
  assert.equal(defaultOutputHasInput('not json'), null);
  assert.equal(defaultOutputHasInput(null), null);
});

test('createSoundGuard skips subprocess on non-macOS and when mic status is already decided', async () => {
  let calls = 0;
  const exec = (_bin, _args, _opts, cb) => {
    calls++;
    cb(null, DUPLEX_VM_JSON);
  };

  const linuxGuard = createSoundGuard({ platform: 'linux', micStatus: () => 'not-determined', exec });
  assert.equal(await linuxGuard(), true);
  assert.equal(calls, 0);

  for (const status of ['granted', 'denied', 'restricted']) {
    const guard = createSoundGuard({ platform: 'darwin', micStatus: () => status, exec });
    assert.equal(await guard(), true);
  }
  assert.equal(calls, 0);
});

test('createSoundGuard blocks duplex default output when mic is not-determined and allows output-only', async () => {
  let stdout = DUPLEX_VM_JSON;
  let calls = 0;
  let t = 1000;
  const guard = createSoundGuard({
    platform: 'darwin',
    micStatus: () => 'not-determined',
    exec: (_bin, _args, _opts, cb) => {
      calls++;
      cb(null, stdout);
    },
    cacheMs: 5000,
    now: () => t,
  });

  assert.equal(await guard(), false);
  assert.equal(calls, 1);

  // Cached within cacheMs.
  stdout = OUTPUT_ONLY_JSON;
  t = 3000;
  assert.equal(await guard(), false);
  assert.equal(calls, 1);

  // Refreshes after cacheMs (e.g. USB headset unplugged -> Built-in Output).
  t = 7000;
  assert.equal(await guard(), true);
  assert.equal(calls, 2);
});

test('createSoundGuard deduplicates concurrent probes and fails closed on errors', async () => {
  let calls = 0;
  let finish;
  const guard = createSoundGuard({
    platform: 'darwin',
    micStatus: () => 'not-determined',
    exec: (_bin, _args, _opts, cb) => {
      calls++;
      finish = () => cb(null, OUTPUT_ONLY_JSON);
    },
  });

  const p1 = guard();
  const p2 = guard();
  assert.equal(calls, 1);
  finish();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);

  const errGuard = createSoundGuard({
    platform: 'darwin',
    micStatus: () => 'not-determined',
    exec: (_bin, _args, _opts, cb) => cb(new Error('boom')),
  });
  assert.equal(await errGuard(), false);
});

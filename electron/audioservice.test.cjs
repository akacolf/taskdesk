const test = require('node:test');
const assert = require('node:assert/strict');
const { findAudioServicePids, restartAudioService, restartSharedAudioService } = require('./audioservice.cjs');

test('findAudioServicePids matches Audio Service utility processes only', () => {
  const pids = findAudioServicePids([
    { pid: 100, type: 'Browser' },
    { pid: 101, type: 'Tab', name: 'Audio Service' },
    { pid: 102, type: 'Utility', serviceName: 'network.mojom.NetworkService', name: 'Network Service' },
    { pid: 103, type: 'Utility', serviceName: 'audio.mojom.AudioService', name: 'Audio Service' },
    { pid: 104, type: 'Utility', name: 'Audio Service' },
    { pid: 103, type: 'Utility', serviceName: 'audio.mojom.AudioService' },
    { pid: 0, type: 'Utility', serviceName: 'audio.mojom.AudioService' },
  ]);
  assert.deepEqual(pids, [103, 104]);
  assert.deepEqual(findAudioServicePids(null), []);
});

test('restartAudioService is a no-op outside Windows', async () => {
  let called = false;
  for (const platform of ['darwin', 'linux']) {
    const ok = await restartAudioService({
      platform,
      getAppMetrics: () => {
        called = true;
        return [{ pid: 42, type: 'Utility', serviceName: 'audio.mojom.AudioService' }];
      },
      kill: () => {
        throw new Error('should not kill');
      },
      wait: async () => {
        throw new Error('should not wait');
      },
    });
    assert.equal(ok, false);
  }
  assert.equal(called, false);
});

test('restartAudioService kills Audio Service utility PIDs on Windows and waits', async () => {
  const killed = [];
  let waited = 0;
  const logs = [];
  const ok = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => [
      { pid: 10, type: 'Browser' },
      { pid: 20, type: 'Utility', serviceName: 'audio.mojom.AudioService' },
    ],
    kill: (pid) => killed.push(pid),
    wait: async (ms) => {
      waited = ms;
    },
    waitMs: 150,
    log: (m) => logs.push(m),
  });
  assert.equal(ok, true);
  assert.deepEqual(killed, [20]);
  assert.equal(waited, 150);
  assert.equal(logs.length, 1);
});

test('restartAudioService returns false and logs when no Audio Service is running, getAppMetrics throws, or kill fails', async () => {
  const noneLogs = [];
  const none = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => [
      { pid: 10, type: 'Browser' },
      { pid: 11, type: 'Utility', serviceName: 'network.mojom.NetworkService' },
    ],
    wait: async () => {
      throw new Error('should not wait');
    },
    log: (m) => noneLogs.push(m),
  });
  assert.equal(none, false);
  assert.equal(noneLogs.length, 1);
  assert.match(noneLogs[0], /no audio service process found/);
  assert.match(noneLogs[0], /network\.mojom\.NetworkService/);

  const errLogs = [];
  const metricsErr = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => {
      throw new Error('boom');
    },
    wait: async () => {
      throw new Error('should not wait');
    },
    log: (m) => errLogs.push(m),
  });
  assert.equal(metricsErr, false);
  assert.equal(errLogs.length, 1);
  assert.match(errLogs[0], /getAppMetrics failed/);

  const goneLogs = [];
  const gone = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => [{ pid: 99, type: 'Utility', serviceName: 'audio.mojom.AudioService' }],
    kill: () => {
      throw new Error('ESRCH');
    },
    wait: async () => {
      throw new Error('should not wait');
    },
    log: (m) => goneLogs.push(m),
  });
  assert.equal(gone, false);
  assert.equal(goneLogs.length, 1);
  assert.match(goneLogs[0], /found pid 99/);
  assert.match(goneLogs[0], /ESRCH/);
});

test('restartSharedAudioService coalesces concurrent restarts and resets afterwards', async () => {
  let kills = 0;
  let releaseWait;
  let notifyWaitStarted;
  const waitStarted = new Promise((resolve) => {
    notifyWaitStarted = resolve;
  });
  const opts = {
    platform: 'win32',
    getAppMetrics: () => [{ pid: 77, type: 'Utility', serviceName: 'audio.mojom.AudioService' }],
    kill: () => {
      kills++;
    },
    wait: () =>
      new Promise((resolve) => {
        releaseWait = resolve;
        notifyWaitStarted();
      }),
    waitMs: 50,
  };
  const first = restartSharedAudioService(opts);
  const second = restartSharedAudioService(opts);
  await waitStarted;
  assert.equal(kills, 1);
  releaseWait();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);

  // A subsequent call after the in-flight reset finishes runs a fresh restart.
  assert.equal(await restartSharedAudioService({ ...opts, wait: async () => {} }), true);
  assert.equal(kills, 2);
});

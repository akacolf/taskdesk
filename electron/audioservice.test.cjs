const test = require('node:test');
const assert = require('node:assert/strict');
const { findAudioServicePids, restartAudioService } = require('./audioservice.cjs');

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

test('restartAudioService returns false when no Audio Service is running or kill fails', async () => {
  const none = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => [{ pid: 10, type: 'Browser' }],
    wait: async () => {
      throw new Error('should not wait');
    },
  });
  assert.equal(none, false);

  const gone = await restartAudioService({
    platform: 'win32',
    getAppMetrics: () => [{ pid: 99, type: 'Utility', serviceName: 'audio.mojom.AudioService' }],
    kill: () => {
      throw new Error('ESRCH');
    },
    wait: async () => {
      throw new Error('should not wait');
    },
  });
  assert.equal(gone, false);
});

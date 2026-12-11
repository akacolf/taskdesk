// Restarts Chromium's out-of-process Audio Service utility on Windows when getUserMedia fails with
// NotAllowedError (#1348). Windows' CapabilityAccessManager / WASAPI client state can remain stuck
// on E_ACCESSDENIED in the running Audio Service process after microphone access is turned back on;
// terminating the utility process makes Chromium spawn a fresh one on the next getUserMedia call
// without restarting the whole app.

const DEFAULT_WAIT_MS = 200;

/** PIDs of Chromium's Audio Service utility process from Electron's app.getAppMetrics(). */
function findAudioServicePids(metrics) {
  if (!Array.isArray(metrics)) return [];
  const pids = [];
  for (const m of metrics) {
    if (!m || m.type !== 'Utility') continue;
    if (m.serviceName !== 'audio.mojom.AudioService' && m.name !== 'Audio Service') continue;
    if (Number.isInteger(m.pid) && m.pid > 0 && !pids.includes(m.pid)) pids.push(m.pid);
  }
  return pids;
}

/**
 * Kills the running Audio Service utility process on Windows and waits briefly for Chromium to tear
 * it down so the next getUserMedia call spawns a fresh process. Returns true if at least one Audio
 * Service process was terminated, false otherwise (and always false on non-Windows platforms).
 */
async function restartAudioService({
  platform = process.platform,
  getAppMetrics,
  kill = (pid) => process.kill(pid),
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  waitMs = DEFAULT_WAIT_MS,
  log = () => {},
} = {}) {
  if (platform !== 'win32') return false;
  let metrics;
  try {
    metrics = typeof getAppMetrics === 'function' ? getAppMetrics() : [];
  } catch {
    return false;
  }
  const pids = findAudioServicePids(metrics);
  if (!pids.length) return false;
  let killed = 0;
  for (const pid of pids) {
    try {
      kill(pid);
      killed++;
    } catch {
      // Already exited between getAppMetrics() and kill().
    }
  }
  if (!killed) return false;
  log(`restarted audio service (${pids.join(', ')})`);
  if (waitMs > 0) await wait(waitMs);
  return true;
}

module.exports = { findAudioServicePids, restartAudioService };

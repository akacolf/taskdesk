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
  } catch (err) {
    log(`audio service reset: getAppMetrics failed (${err && err.message ? err.message : err})`);
    return false;
  }
  const pids = findAudioServicePids(metrics);
  if (!pids.length) {
    const utilities = Array.isArray(metrics)
      ? metrics.filter((m) => m && m.type === 'Utility').map((m) => m.serviceName || m.name || 'unknown')
      : [];
    log(`audio service reset: no audio service process found${utilities.length ? ` (utilities: ${utilities.join(', ')})` : ''}`);
    return false;
  }
  const killed = [];
  const failed = [];
  for (const pid of pids) {
    try {
      kill(pid);
      killed.push(pid);
    } catch (err) {
      // Already exited between getAppMetrics() and kill(), or access denied.
      failed.push(`${pid}: ${err && (err.code || err.message) ? (err.code || err.message) : err}`);
    }
  }
  if (!killed.length) {
    log(`audio service reset: found pid ${pids.join(', ')} but could not terminate (${failed.join('; ')})`);
    return false;
  }
  log(`restarted audio service (killed pid ${killed.join(', ')}${failed.length ? `; failed: ${failed.join('; ')}` : ''})`);
  if (waitMs > 0) await wait(waitMs);
  return true;
}

let inFlightReset = null;

/**
 * Coalesces concurrent Audio Service restarts in the main process so two callers (e.g. reply box and
 * dictation overlay) share one reset instead of racing on ESRCH or killing a newly spawned process.
 */
function restartSharedAudioService(opts) {
  if (!inFlightReset) {
    inFlightReset = Promise.resolve()
      .then(() => restartAudioService(opts))
      .finally(() => {
        inFlightReset = null;
      });
  }
  return inFlightReset;
}

module.exports = { findAudioServicePids, restartAudioService, restartSharedAudioService };

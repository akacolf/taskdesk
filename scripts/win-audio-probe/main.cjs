// Throwaway probe for #1348 on a Windows CI runner: runs the PR's real audioservice.cjs inside Electron.
const { app, BrowserWindow, session } = require('electron');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { findAudioServicePids, restartAudioService } = require(path.join(__dirname, '../../electron/audioservice.cjs'));

const out = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); out.push(s); console.log(s); };
const utilities = () => app.getAppMetrics().filter((m) => m.type === 'Utility').map((m) => ({ pid: m.pid, serviceName: m.serviceName, name: m.name }));
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const setConsent = (v) => {
  for (const k of [KEY, KEY + '\\NonPackaged']) {
    try { execFileSync('reg', ['add', k, '/v', 'Value', '/t', 'REG_SZ', '/d', v, '/f']); } catch (e) { log('reg failed', k, String(e.message)); }
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = {};

app.whenReady().then(async () => { try {
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(true));
  session.defaultSession.setPermissionCheckHandler(() => true);
  const win = new BrowserWindow({ show: true, webPreferences: { contextIsolation: true } });
  const srv = require('node:http').createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>probe</title>'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await win.loadURL(`http://127.0.0.1:${srv.address().port}/`);
  const gum = () => win.webContents.executeJavaScript(`(async () => {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput').map((d) => d.label || d.deviceId);
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); const label = s.getAudioTracks()[0]?.label; s.getTracks().forEach((t) => t.stop()); return { ok: true, label, devs }; }
    catch (e) { return { ok: false, name: e.name, message: e.message, devs }; }
  })()`);
  const reset = () => restartAudioService({ getAppMetrics: () => app.getAppMetrics(), log: (t) => log('  [reset]', t) });

  log('electron', process.versions.electron, 'chrome', process.versions.chrome, 'args', process.argv.slice(2).join(' '));
  setConsent('Allow');
  log('1. getUserMedia (consent Allow):', await gum());
  await sleep(500);
  const u1 = utilities();
  log('   utility processes:', u1);
  const pids1 = findAudioServicePids(app.getAppMetrics());
  checks.audioServiceFound = pids1.length > 0;
  log('   findAudioServicePids:', pids1);

  log('2. restartAudioService:');
  const r = await reset();
  checks.resetKilled = r === true;
  await sleep(500);
  const gone = pids1.every((p) => !app.getAppMetrics().some((m) => m.pid === p));
  checks.oldPidGone = gone;
  log('   result', r, 'old pid gone', gone);
  const g2 = await gum();
  log('   getUserMedia after reset:', g2);
  await sleep(500);
  const pids2 = findAudioServicePids(app.getAppMetrics());
  checks.respawned = pids2.length > 0 && pids2.every((p) => !pids1.includes(p));
  checks.rendererAlive = !win.webContents.isCrashed();
  log('   new audio service pids', pids2, 'renderer alive', checks.rendererAlive);

  log('3. Windows privacy: microphone Deny');
  setConsent('Deny');
  const g3 = await gum();
  log('   getUserMedia (Deny):', g3);
  setConsent('Allow');
  await sleep(500);
  const g4 = await gum();
  log('   getUserMedia after Allow, no reset (stuck if NotAllowedError):', g4);
  const r2 = await reset();
  const g5 = await gum();
  log('   reset', r2, 'then getUserMedia:', g5);
  checks.privacy = { denied: g3.ok ? 'ok' : g3.name, afterAllowNoReset: g4.ok ? 'ok' : g4.name, afterReset: g5.ok ? 'ok' : g5.name };

  log('CHECKS', checks);
  require('node:fs').writeFileSync(process.env.PROBE_OUT || 'probe.json', JSON.stringify({ checks, log: out }, null, 2));
  app.exit(checks.audioServiceFound && checks.resetKilled && checks.oldPidGone && checks.respawned && checks.rendererAlive ? 0 : 1);
  } catch (e) { log('PROBE ERROR', String(e && e.stack || e)); require('node:fs').writeFileSync(process.env.PROBE_OUT || 'probe.json', JSON.stringify({ checks, log: out }, null, 2)); app.exit(3); }
});
setTimeout(() => { log('TIMEOUT', checks); app.exit(2); }, 90_000);

// Drive my screen (server/screenhold.ts, #4552): while one chat may drive this computer's real screen, the desktop app
// shows a sign over the whole screen (a coloured frame and a label, clicks go through, kept out of screenshots) and
// watches for the person's own mouse and keys. The page (web/ScreenBanner.tsx) turns it on and off and passes every
// report on to the server, which pauses the hold on input that was not the agent's own. Same on the Mac, Windows and
// Linux: Electron's system idle time and cursor position. Tested in screensign.test.cjs (the sampling).

const SAMPLE_MS = 250;
const REPORT_MS = 1000;

/**
 * One sample of the person's input: `idleSec` (powerMonitor.getSystemIdleTime, whole seconds) and the cursor. Returns
 * how long ago the newest input was at the earliest (ms; null: none since the last sample) and the state to keep.
 * The earliest bound keeps the agent's own clicks out: input the server cannot place outside its calls is not counted.
 */
function sample(prev, { idleSec, cursor, now }) {
  const moved = !!prev?.cursor && !!cursor && (prev.cursor.x !== cursor.x || prev.cursor.y !== cursor.y);
  const next = { cursor, at: now };
  if (moved) return { agoMs: SAMPLE_MS, next };
  // Idle went back to 0: input within the last second (keys too, which move no cursor).
  if (Number.isFinite(idleSec) && idleSec === 0 && prev && (prev.idleSec ?? 0) > 0) return { agoMs: 999, next: { ...next, idleSec } };
  return { agoMs: null, next: { ...next, idleSec } };
}

/** The sign's page: a frame around the screen and a label at the top, in the `warn` token (design/tokens.json). */
function signHtml(text) {
  const esc = String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return (
    '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}' +
    'body{box-sizing:border-box;border:4px solid #b45309;border-radius:10px}' +
    'div{position:fixed;top:10px;left:50%;transform:translateX(-50%);background:#b45309;color:#fafafa;font:600 13px -apple-system,system-ui,sans-serif;' +
    'padding:6px 14px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);white-space:nowrap}</style>' +
    `<div>${esc}</div>`
  );
}

/**
 * The sign and the watch. `set({ text })` shows it (and starts the reports), `set(null)` hides it. `report(agoMs)`
 * goes to the page about once a second while it shows (null: no input), at once on input.
 */
function createScreenSign({ BrowserWindow, screen, powerMonitor, report }) {
  let sign = null;
  let timer = null;
  let last = null;
  let lastReport = 0;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    last = null;
    if (sign && !sign.isDestroyed()) sign.destroy();
    sign = null;
  };
  const tick = () => {
    const now = Date.now();
    let cursor = null;
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      // No cursor (a Wayland session may refuse): idle time alone.
    }
    const s = sample(last, { idleSec: powerMonitor.getSystemIdleTime(), cursor, now });
    last = s.next;
    if (s.agoMs !== null || now - lastReport >= REPORT_MS) {
      lastReport = now;
      report(s.agoMs);
    }
  };
  const set = (state) => {
    if (!state) return stop();
    const { bounds } = screen.getPrimaryDisplay();
    if (!sign || sign.isDestroyed()) {
      sign = new BrowserWindow({
        ...bounds,
        frame: false,
        transparent: true,
        focusable: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        hasShadow: false,
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
      });
      sign.setIgnoreMouseEvents(true);
      sign.setAlwaysOnTop(true, 'screen-saver');
      sign.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      // Not in screenshots: the agent sees the screen as the person's apps draw it (Mac and Windows).
      sign.setContentProtection?.(true);
    }
    sign.setBounds(bounds);
    void sign.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(signHtml(state.text))).then(() => sign?.showInactive());
    if (!timer) {
      last = null;
      lastReport = 0;
      timer = setInterval(tick, SAMPLE_MS);
      tick();
    }
  };
  return { set, stop };
}

module.exports = { sample, signHtml, createScreenSign, SAMPLE_MS, REPORT_MS };

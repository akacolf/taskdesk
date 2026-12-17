// Drive my screen (server/screenhold.ts, #4552): while one chat may drive this computer's real screen, the desktop app
// shows a sign over the whole screen (a coloured frame and a label, clicks go through, kept out of screenshots) and
// watches for the person's own mouse and keys. The page (web/ScreenBanner.tsx) turns it on and off and passes every
// report on to the server, which pauses the hold on input that was not the agent's own. Same on the Mac, Windows and
// Linux: Electron's system idle time and cursor position. Tested in screensign.test.cjs (the sampling).
//
// The agent pointer: each desktop-scoped pointer call of the agent (server `screen-pointer`, kit/lib/screenhold.mjs
// agentPoint) moves a halo with a label to the spot it lands on (a ripple on a click), so the person sees what the agent
// is about to do. The same spot tells the agent's own pointer moves from the person's: the pointer arriving there is the
// agent's, the pointer leaving it is the person's (`away`, counted also right after the agent's call).

const SAMPLE_MS = 250;
const REPORT_MS = 1000;
/** The pointer within this many points of the agent's spot is on it. */
const SPOT_PX = 3;
/** The pointer arriving at the agent's spot counts as the agent's own move for this long after the call named it. */
const OWN_MOVE_MS = 10_000;

const atSpot = (c, p) => !!c && !!p && Math.abs(c.x - p.x) <= SPOT_PX && Math.abs(c.y - p.y) <= SPOT_PX;

/**
 * One sample of the person's input: `idleSec` (powerMonitor.getSystemIdleTime, whole seconds) and the cursor. Returns
 * how long ago the newest input was at the earliest (ms; null: none since the last sample), whether the pointer left
 * the agent's spot (`away`), and the state to keep. The earliest bound keeps the agent's own clicks out: input the
 * server cannot place outside its calls is not counted. `agent`: the agent's last spot `{x, y, at}` (null: none yet).
 */
function sample(prev, { idleSec, cursor, now, agent = null }) {
  const moved = !!prev?.cursor && !!cursor && (prev.cursor.x !== cursor.x || prev.cursor.y !== cursor.y);
  const next = { cursor, at: now, idleSec };
  if (moved) {
    // Arrived at the spot the agent's call named: the agent's own move (its click resets the idle time too).
    if (agent && now - agent.at <= OWN_MOVE_MS && atSpot(cursor, agent)) return { agoMs: null, away: false, next: { ...next, own: true } };
    return { agoMs: SAMPLE_MS, away: !!agent && atSpot(prev.cursor, agent), next };
  }
  // Idle went back to 0: input within the last second (keys too, which move no cursor). Not right after the agent's own move.
  if (Number.isFinite(idleSec) && idleSec === 0 && prev && (prev.idleSec ?? 0) > 0 && !prev.own) return { agoMs: 999, away: false, next };
  return { agoMs: null, away: false, next };
}

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * The sign's page: a frame around the screen and a label at the top, in the `warn` token (design/tokens.json), and the
 * agent pointer (hidden until the agent's first spot; `pointer` its label). Its one script only moves the pointer:
 * `point(x, y, act)` with numbers and one of a fixed set of words (createScreenSign), nothing from outside the app.
 */
function signHtml(text, pointer = 'Agent') {
  return (
    '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}' +
    'body{box-sizing:border-box;border:4px solid #b45309;border-radius:10px;font:600 13px -apple-system,system-ui,sans-serif}' +
    '#label{position:fixed;top:10px;left:50%;transform:translateX(-50%);background:#b45309;color:#fafafa;' +
    'padding:6px 14px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);white-space:nowrap}' +
    // The agent pointer: a halo around the spot (the real pointer sits in its middle) and its label below right.
    '#ap{position:fixed;left:0;top:0;opacity:0;transition:transform 220ms cubic-bezier(.2,.8,.2,1),opacity 300ms;pointer-events:none}' +
    '#ap.on{opacity:1}#ap.rest{opacity:.55}' +
    '#halo{position:absolute;left:-14px;top:-14px;width:28px;height:28px;box-sizing:border-box;border-radius:50%;border:2px solid #b45309;' +
    'background:rgba(180,83,9,.16);box-shadow:0 0 0 1px rgba(250,250,250,.7)}' +
    '#tag{position:absolute;left:16px;top:16px;background:#b45309;color:#fafafa;font-size:11px;padding:2px 8px;border-radius:999px;' +
    'box-shadow:0 1px 6px rgba(0,0,0,.25);white-space:nowrap}' +
    '.ring{position:absolute;left:-14px;top:-14px;width:28px;height:28px;box-sizing:border-box;border-radius:50%;border:2px solid #b45309;' +
    'animation:ring 450ms ease-out forwards}@keyframes ring{to{transform:scale(2.2);opacity:0}}' +
    '@media (prefers-reduced-motion:reduce){#ap{transition:opacity 300ms}.ring{animation:fade 450ms forwards}@keyframes fade{to{opacity:0}}}' +
    '</style>' +
    `<div id="label">${esc(text)}</div><div id="ap"><div id="halo"></div><div id="tag">${esc(pointer)}</div></div>` +
    '<script>(()=>{const ap=document.getElementById("ap");let rest=0;' +
    'window.point=(x,y,act)=>{ap.style.transform="translate("+x+"px,"+y+"px)";ap.className="on";clearTimeout(rest);' +
    'rest=setTimeout(()=>{ap.className="on rest"},6000);' +
    'if(act==="click"||act==="drag"){const r=document.createElement("div");r.className="ring";ap.appendChild(r);setTimeout(()=>r.remove(),500)}};' +
    'window.hidePoint=()=>{ap.className=""}})()</script>'
  );
}

/** The acts the sign draws (kit/lib/screenhold.mjs agentPoint). */
const ACTS = new Set(['click', 'drag', 'move', 'scroll']);

/**
 * An agent's spot from the page, cleaned: `{x, y, act}` in Cua Driver's screen coordinates, or null. Cua Driver
 * takes points on the Mac (as Electron does) and pixels on Windows and Linux: `toDip` turns those into Electron's.
 */
function cleanPoint(p, toDip) {
  if (!p || typeof p !== 'object') return null;
  const x = Number(p.x);
  const y = Number(p.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e6 || Math.abs(y) > 1e6) return null;
  const d = toDip ? toDip({ x: Math.round(x), y: Math.round(y) }) : { x, y };
  return { x: Math.round(d.x), y: Math.round(d.y), act: ACTS.has(p.act) ? p.act : 'move' };
}

/**
 * The sign and the watch. `set({ text, pointer })` shows it (and starts the reports), `set(null)` hides it.
 * `point({x, y, act})` moves the agent pointer there. `report(agoMs, away)` goes to the page about once a second while
 * it shows (null: no input), at once on input.
 */
function createScreenSign({ BrowserWindow, screen, powerMonitor, report, platform = process.platform }) {
  let sign = null;
  let timer = null;
  let last = null;
  let lastReport = 0;
  let agent = null;
  let shownBounds = null;
  const toDip = platform !== 'darwin' && typeof screen.screenToDipPoint === 'function' ? (p) => screen.screenToDipPoint(p) : null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    last = null;
    agent = null;
    shownBounds = null;
    if (sign && !sign.isDestroyed()) sign.destroy();
    sign = null;
  };
  const point = (p) => {
    const c = cleanPoint(p, toDip);
    if (!c || !timer) return false;
    agent = { x: c.x, y: c.y, at: Date.now() };
    const b = shownBounds;
    // The sign covers the main display: a spot on another one is still the agent's (the watch), but not drawn.
    if (!sign || sign.isDestroyed() || !b || c.x < b.x || c.y < b.y || c.x >= b.x + b.width || c.y >= b.y + b.height) return true;
    void sign.webContents?.executeJavaScript(`window.point&&window.point(${c.x - b.x},${c.y - b.y},${JSON.stringify(c.act)})`).catch(() => {});
    return true;
  };
  const tick = () => {
    const now = Date.now();
    let cursor = null;
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      // No cursor (a Wayland session may refuse): idle time alone.
    }
    const s = sample(last, { idleSec: powerMonitor.getSystemIdleTime(), cursor, now, agent });
    last = s.next;
    if (s.agoMs !== null || now - lastReport >= REPORT_MS) {
      lastReport = now;
      report(s.agoMs, s.away);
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
        // Its one script moves the agent pointer (signHtml); no preload, no node, nothing loaded from outside.
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
      });
      // It never goes anywhere else nor opens a window.
      sign.webContents?.on?.('will-navigate', (e) => e.preventDefault());
      sign.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
      sign.setIgnoreMouseEvents(true);
      sign.setAlwaysOnTop(true, 'screen-saver');
      sign.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      // Not in screenshots: the agent sees the screen as the person's apps draw it (Mac and Windows).
      sign.setContentProtection?.(true);
    }
    sign.setBounds(bounds);
    shownBounds = bounds;
    void sign.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(signHtml(state.text, state.pointer))).then(() => sign?.showInactive());
    if (!timer) {
      last = null;
      lastReport = 0;
      timer = setInterval(tick, SAMPLE_MS);
      tick();
    }
  };
  return { set, point, stop };
}

module.exports = { sample, signHtml, cleanPoint, createScreenSign, SAMPLE_MS, REPORT_MS, SPOT_PX, OWN_MOVE_MS };

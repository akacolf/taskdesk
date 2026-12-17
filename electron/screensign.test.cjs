// Drive my screen's sign (screensign.cjs): the sampling of the person's own input and the sign's page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, signHtml, createScreenSign, SAMPLE_MS } = require('./screensign.cjs');

test('a moved cursor is input; the first sample is not', () => {
  const a = sample(null, { idleSec: 5, cursor: { x: 1, y: 1 }, now: 0 });
  assert.equal(a.agoMs, null);
  const b = sample(a.next, { idleSec: 5, cursor: { x: 1, y: 1 }, now: 250 });
  assert.equal(b.agoMs, null, 'still');
  const c = sample(b.next, { idleSec: 0, cursor: { x: 9, y: 1 }, now: 500 });
  assert.equal(c.agoMs, SAMPLE_MS);
});

test('keys: idle back to 0 is input within the last second, counted at its earliest', () => {
  const a = sample(null, { idleSec: 3, cursor: null, now: 0 });
  const b = sample(a.next, { idleSec: 0, cursor: null, now: 250 });
  assert.equal(b.agoMs, 999);
  const c = sample(b.next, { idleSec: 0, cursor: null, now: 500 });
  assert.equal(c.agoMs, null, 'the same input once');
});

test('the sign escapes its text', () => {
  assert.match(signHtml('<b>x</b> & "y"'), /&lt;b&gt;x&lt;\/b&gt; &amp; &quot;y&quot;/);
});

test('shown: click-through, on top, out of screenshots, reports at once; hidden: stopped', () => {
  const made = [];
  class FakeWin {
    constructor(o) { this.o = o; this.calls = []; made.push(this); }
    setIgnoreMouseEvents(v) { this.calls.push(['ignore', v]); }
    setAlwaysOnTop(v, l) { this.calls.push(['top', v, l]); }
    setVisibleOnAllWorkspaces() {}
    setContentProtection(v) { this.calls.push(['protect', v]); }
    setBounds() {}
    loadURL() { return Promise.resolve(); }
    showInactive() {}
    isDestroyed() { return !!this.gone; }
    destroy() { this.gone = true; }
  }
  const reports = [];
  const s = createScreenSign({
    BrowserWindow: FakeWin,
    screen: { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 100, height: 100 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    powerMonitor: { getSystemIdleTime: () => 4 },
    report: (ms) => reports.push(ms),
  });
  s.set({ text: 'Driving' });
  assert.equal(made.length, 1);
  assert.equal(made[0].o.focusable, false);
  assert.deepEqual(made[0].calls.slice(0, 3), [['ignore', true], ['top', true, 'screen-saver'], ['protect', true]]);
  assert.deepEqual(reports, [null], 'reports at once that it watches');
  s.set(null);
  assert.equal(made[0].gone, true);
});

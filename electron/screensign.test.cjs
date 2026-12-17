// Drive my screen's sign (screensign.cjs): the sampling of the person's own input and the sign's page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, signHtml, cleanPoint, createScreenSign, SAMPLE_MS, OWN_MOVE_MS } = require('./screensign.cjs');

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

test('the sign escapes its text and the agent pointer\'s label', () => {
  assert.match(signHtml('<b>x</b> & "y"'), /&lt;b&gt;x&lt;\/b&gt; &amp; &quot;y&quot;/);
  const h = signHtml('Driving', '<i>Agent</i>');
  assert.match(h, /id="tag">&lt;i&gt;Agent&lt;\/i&gt;</);
  assert.doesNotMatch(h, /<i>/);
});

test("the agent's spot: arriving there is the agent's own move, leaving it is the person's (away)", () => {
  const agent = { x: 50, y: 60, at: 0 };
  const a = sample(null, { idleSec: 5, cursor: { x: 1, y: 1 }, now: 0, agent });
  const own = sample(a.next, { idleSec: 0, cursor: { x: 51, y: 60 }, now: 250, agent });
  assert.equal(own.agoMs, null, 'the agent moved it to its spot');
  const click = sample(own.next, { idleSec: 0, cursor: { x: 51, y: 60 }, now: 500, agent });
  assert.equal(click.agoMs, null, 'its click (idle back to 0) is its own too');
  const left = sample(click.next, { idleSec: 0, cursor: { x: 200, y: 60 }, now: 750, agent });
  assert.equal(left.agoMs, SAMPLE_MS);
  assert.equal(left.away, true, 'off the agent\'s spot: the person');
  const more = sample(left.next, { idleSec: 0, cursor: { x: 210, y: 60 }, now: 1000, agent });
  assert.equal(more.away, false, 'elsewhere: plain input');
  const old = sample(a.next, { idleSec: 0, cursor: { x: 50, y: 60 }, now: OWN_MOVE_MS + 1, agent });
  assert.equal(old.agoMs, SAMPLE_MS, 'a long gone spot is no proof');
  const none = sample(a.next, { idleSec: 0, cursor: { x: 9, y: 9 }, now: 250 });
  assert.equal(none.away, false, 'no spot yet');
});

test('a spot from the page: numbers only, a known act, in Electron\'s points', () => {
  assert.deepEqual(cleanPoint({ x: 10.6, y: '20', act: 'click' }), { x: 11, y: 20, act: 'click' });
  assert.deepEqual(cleanPoint({ x: 1, y: 2, act: '");alert(1)//' }), { x: 1, y: 2, act: 'move' });
  assert.equal(cleanPoint({ x: 'a', y: 2 }), null);
  assert.equal(cleanPoint({ x: 1e9, y: 2 }), null);
  assert.equal(cleanPoint(null), null);
  assert.deepEqual(cleanPoint({ x: 200, y: 100, act: 'drag' }, (p) => ({ x: p.x / 2, y: p.y / 2 })), { x: 100, y: 50, act: 'drag' }, 'pixels to points');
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
    get webContents() { return (this.wc ??= { js: [], on() {}, setWindowOpenHandler() {}, executeJavaScript: (c) => (this.wc.js.push(c), Promise.resolve()) }); }
  }
  const reports = [];
  const s = createScreenSign({
    BrowserWindow: FakeWin,
    screen: { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 100, height: 100 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    powerMonitor: { getSystemIdleTime: () => 4 },
    report: (ms) => reports.push(ms),
    platform: 'darwin',
  });
  s.set({ text: 'Driving' });
  assert.equal(made.length, 1);
  assert.equal(made[0].o.focusable, false);
  assert.deepEqual(made[0].calls.slice(0, 3), [['ignore', true], ['top', true, 'screen-saver'], ['protect', true]]);
  assert.deepEqual(reports, [null], 'reports at once that it watches');
  assert.equal(s.point({ x: 30, y: 40, act: 'click' }), true);
  assert.deepEqual(made[0].wc.js, ['window.point&&window.point(30,40,"click")'], 'drawn on the sign');
  assert.equal(s.point({ x: 300, y: 40, act: 'click' }), true, 'another display: still the agent\'s spot');
  assert.equal(made[0].wc.js.length, 1, 'not drawn off the sign');
  s.set(null);
  assert.equal(made[0].gone, true);
  assert.equal(s.point({ x: 30, y: 40, act: 'click' }), false, 'no sign: nothing');
});

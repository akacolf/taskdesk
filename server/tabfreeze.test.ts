// Freezing idle tabs (tabfreeze.ts) and the mux's thaw before any message reaches a frozen tab (cdpmux.ts): the rules,
// the mux with a fake Chrome, and a real Chrome (skipped when none is installed).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { CdpMux as CdpMuxT } from './cdpmux.ts';
import type { ServerBrowser as ServerBrowserT } from './browser.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tabfreeze-test-'));
process.env.TASKDESK_DATA = path.join(TMP, 'data');
const { CdpMux } = await import('./cdpmux.ts');
const { ServerBrowser, findChrome } = await import('./browser.ts');
const { TabFreezer, freezeIdleMs, tabsToFreeze } = await import('./tabfreeze.ts');

const BIN = findChrome();
const skip = BIN ? false : 'no Chrome or Chromium on this machine';
let browser: ServerBrowserT | null = null;

// A page that counts while it runs (a frozen page stops counting).
const PAGE = `<!doctype html><title>count</title><script>window.n = 0; setInterval(() => n++, 20);</script>`;
const site = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));

after(async () => {
  await browser?.stop();
  site.closeAllConnections();
  site.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('freeze after: 5 minutes by default, 0 or off never, minutes as given', () => {
  assert.equal(freezeIdleMs({}), 5 * 60_000);
  assert.equal(freezeIdleMs({ TASKDESK_TAB_FREEZE_MIN: 'off' }), 0);
  assert.equal(freezeIdleMs({ TASKDESK_TAB_FREEZE_MIN: '0' }), 0);
  assert.equal(freezeIdleMs({ TASKDESK_TAB_FREEZE_MIN: '2' }), 2 * 60_000);
  assert.equal(freezeIdleMs({ TASKDESK_TAB_FREEZE_MIN: 'soon' }), 5 * 60_000);
});

test('which tabs freeze: idle web pages only; never a kept, busy, frozen or blank one', () => {
  const now = 1_000_000;
  const tabs = [
    { id: 'idle', url: 'https://a.example/', lastUse: now - 400_000 },
    { id: 'recent', url: 'https://b.example/', lastUse: now - 10_000 },
    { id: 'watched', url: 'https://c.example/', lastUse: now - 400_000 },
    { id: 'busy', url: 'https://d.example/', lastUse: now - 400_000 },
    { id: 'frozen', url: 'https://e.example/', lastUse: now - 400_000 },
    { id: 'blank', url: 'about:blank', lastUse: now - 400_000 },
  ];
  const got = tabsToFreeze(tabs, { now, idleMs: 300_000, keep: new Set(['watched']), frozen: (id) => id === 'frozen', busy: (id) => id === 'busy' });
  assert.deepEqual(got, ['idle']);
  assert.deepEqual(tabsToFreeze(tabs, { now, idleMs: 0, keep: new Set(), frozen: () => false, busy: () => false }), [], 'off: none');
});

class FakeChrome extends EventEmitter {
  sent: { method: string; sessionId?: string }[] = [];
  send(s: string) {
    const m = JSON.parse(s) as { id: number; method: string; sessionId?: string };
    this.sent.push({ method: m.method, sessionId: m.sessionId });
    const p = (JSON.parse(s) as { params?: { targetId?: string } }).params;
    const result = m.method === 'Target.attachToBrowserTarget' ? { sessionId: `browser-${this.sent.length}` } : m.method === 'Target.attachToTarget' ? { sessionId: `s-${p?.targetId}` } : {};
    setImmediate(() => this.emit('message', JSON.stringify({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) })));
  }
}

test('the mux: a message for a frozen tab waits for the thaw, the order stays, other tabs and the freezer go at once', async () => {
  const chrome = new FakeChrome();
  const mux = new CdpMux(chrome);
  const agent = await mux.addClient('agent', () => {});
  const freezer = await mux.addClient('internal', () => {});
  freezer.exempt = true;
  const attach = (c: typeof agent, targetId: string) => c.send(JSON.stringify({ id: 100, method: 'Target.attachToTarget', params: { targetId, flatten: true } }));
  attach(agent, 'tab-a');
  attach(agent, 'tab-b');
  await sleep(20);
  freezer.sessions.add('s-f');
  mux.targets.set('s-f', 'tab-a');
  let thawed = false;
  let release: () => void = () => {};
  mux.markFrozen('tab-a', () => new Promise<void>((r) => (release = () => ((thawed = true), r()))));
  const before = chrome.sent.length;
  const sent = () => chrome.sent.slice(before).map((s) => `${s.method}@${s.sessionId}`);
  agent.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {}, sessionId: 's-tab-a' }));
  agent.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: {}, sessionId: 's-tab-b' }));
  freezer.send(JSON.stringify({ id: 3, method: 'Page.setWebLifecycleState', params: { state: 'active' }, sessionId: 's-f' }));
  // a frame of tab-a, attached under its session, belongs to tab-a too
  chrome.emit('message', JSON.stringify({ method: 'Target.attachedToTarget', sessionId: 's-tab-a', params: { sessionId: 's-frame', targetInfo: { targetId: 'frame-1', type: 'iframe' } } }));
  assert.equal(mux.tabOf('s-frame'), 'tab-a');
  await sleep(20);
  assert.deepEqual(sent(), ['Page.setWebLifecycleState@s-f'], 'the agent waits for the thaw (also its call on another tab, to keep its order); the freezer does not');
  assert.ok(mux.isFrozen('tab-a'));
  release();
  await sleep(20);
  assert.ok(thawed);
  assert.equal(mux.isFrozen('tab-a'), false);
  assert.deepEqual(sent().slice(1), ['Runtime.evaluate@s-tab-a', 'Page.navigate@s-tab-b'], 'then in order');
  assert.ok((mux.lastUse.get('tab-a') ?? 0) > 0 && (mux.lastUse.get('tab-b') ?? 0) > 0);
  // a browser-level call that names the tab thaws it too
  let again = false;
  mux.markFrozen('tab-b', async () => void (again = true));
  agent.send(JSON.stringify({ id: 4, method: 'Target.activateTarget', params: { targetId: 'tab-b' } }));
  await sleep(20);
  assert.ok(again);
  assert.equal(sent().at(-1), `Target.activateTarget@${agent.browserSession}`);
});

test('real Chrome: an idle tab is frozen; an agent call to it thaws it first and succeeds; the live view thaws it; the watched tab stays', { skip }, async () => {
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
  browser = new ServerBrowser({ name: 'default', bin: BIN!, dir: path.join(TMP, 'profile'), sandbox: process.env.CI ? false : undefined,
    // Background tabs unthrottled, as in the server browser's window (browser.ts args()).
    extraArgs: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
  const mux = (await browser.start()) as CdpMuxT;
  assert.ok(mux, `Chrome did not start: ${browser.error}`);
  const agent = await mux.caller('agent');
  const a = (await agent.cdp.call<{ targetId: string }>('Target.createTarget', { url: `${url}a`, background: true })).targetId;
  const b = (await agent.cdp.call<{ targetId: string }>('Target.createTarget', { url: `${url}b`, background: true })).targetId;
  const sa = (await agent.cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId: a, flatten: true })).sessionId;
  await sleep(500);

  const freezer = new TabFreezer({ mux, idleMs: 300, keep: () => [b], tickMs: 3_600_000 });
  await freezer.start();
  // Tabs open at the start may be frozen from an earlier run: they count as frozen until used or frozen again.
  assert.ok(mux.isFrozen(a));
  await sleep(400);
  assert.equal(await freezer.tick(), 1, 'only the idle tab, not the watched one');
  assert.ok(mux.isFrozen(a));

  // An exempt observer (like the freezer) sees the frozen page without thawing it: it does not count.
  const obs = await mux.caller('internal');
  obs.client.exempt = true;
  const count = async (t: string) => {
    const { sessionId } = await obs.cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId: t, flatten: true });
    try {
      return (await obs.cdp.call<{ result: { value: number } }>('Runtime.evaluate', { expression: 'n', returnByValue: true }, sessionId)).result.value;
    } finally {
      void obs.cdp.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  };
  const c1 = await count(a);
  await sleep(300);
  assert.equal(await count(a), c1, 'frozen: the page stops counting');
  assert.ok((await count(b)) > 0);

  // The agent's call needs a running timer: on a frozen page it would never end. It thaws first and succeeds.
  const r = await agent.cdp.call<{ result: { value: number } }>('Runtime.evaluate', { expression: 'new Promise((r) => setTimeout(() => r(n), 50))', awaitPromise: true, returnByValue: true }, sa, 5_000);
  assert.ok(r.result.value >= c1);
  assert.equal(mux.isFrozen(a), false);
  const c2 = await count(a);
  await sleep(300);
  assert.ok((await count(a)) > c2, 'active again: it counts');

  // Frozen again after the idle time; a live view attaching to it thaws it.
  await sleep(400);
  assert.equal(await freezer.tick(), 1);
  assert.ok(mux.isFrozen(a));
  const view = await mux.caller('view');
  await view.cdp.call('Target.attachToTarget', { targetId: a, flatten: true });
  assert.equal(mux.isFrozen(a), false);
  const c3 = await count(a);
  await sleep(300);
  assert.ok((await count(a)) > c3, 'the view thawed it');

  // A page that is busy (a call still running) is not frozen.
  await sleep(400);
  const pending = agent.cdp.call('Runtime.evaluate', { expression: 'new Promise((r) => setTimeout(r, 800))', awaitPromise: true }, sa, 5_000);
  await sleep(50);
  assert.equal(await freezer.tick(), 0, 'mid-call: stays active');
  await pending;

  freezer.stop();
  view.client.close();
  obs.client.close();
  agent.client.close();
});

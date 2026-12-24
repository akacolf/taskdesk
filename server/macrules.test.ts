import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MacTunnelGuard, macAgentFilter } from './macrules.ts';

const msg = (o: object) => JSON.stringify(o);
const reply = (o: object) => JSON.parse(macAgentFilter(msg(o)).reply ?? 'null');

test("an agent in the person's Chrome on the Mac opens only web pages, never the Mac's files", () => {
  for (const url of ['file:///Users/alice/.ssh/id_ed25519', ' FILE:///etc/hosts', 'chrome://settings', 'chrome-extension://abc/popup.html', 'view-source:file:///x', 'data:text/html,x']) {
    for (const method of ['Page.navigate', 'Target.createTarget', 'Fetch.continueRequest', 'Network.loadNetworkResource']) {
      const r = reply({ id: 1, method, params: { url }, sessionId: 'S' });
      assert.ok(r?.error, `${method} ${url} went through`);
      assert.equal(r.sessionId, 'S');
    }
  }
  assert.equal(macAgentFilter(msg({ id: 2, method: 'Page.navigate', params: { url: 'https://example.com/' } })).forward !== undefined, true);
});

test("an agent cannot hand a page a file of the Mac, choose the Mac's download folder or close the person's Chrome", () => {
  assert.ok(reply({ id: 1, method: 'DOM.setFileInputFiles', params: { files: ['/Users/alice/Documents/passport.pdf'], backendNodeId: 4 } }).error);
  assert.ok(reply({ id: 2, method: 'DOM.setFileInputFiles', params: { backendNodeId: 4 } }).error);
  assert.ok(reply({ id: 3, method: 'Input.dispatchDragEvent', params: { type: 'drop', x: 1, y: 1, data: { items: [], files: ['/etc/hosts'] } } }).error);
  // A drag without files is plain input.
  assert.ok(macAgentFilter(msg({ id: 4, method: 'Input.dispatchDragEvent', params: { type: 'dragEnter', x: 1, y: 1, data: { items: [] } } })).forward);
  for (const method of ['Browser.setDownloadBehavior', 'Page.setDownloadBehavior']) assert.deepEqual(reply({ id: 5, method, params: { behavior: 'allow', downloadPath: '/Users/alice/Library/LaunchAgents' } }), { id: 5, result: {} });
  for (const method of ['Browser.close', 'Browser.crash', 'Target.openDevTools', 'Target.exposeDevToolsProtocol', 'Extensions.loadUnpacked', 'Extensions.getStorageItems']) assert.ok(reply({ id: 6, method, params: {} }).error, method);
});

test('the focus rules still apply after the agent rules', () => {
  assert.deepEqual(reply({ id: 7, method: 'Page.bringToFront', sessionId: 'S' }), { id: 7, result: {}, sessionId: 'S' });
  const f = JSON.parse(macAgentFilter(msg({ id: 8, method: 'Target.createTarget', params: { url: 'https://example.com/' } })).forward!);
  assert.equal(f.params.background, true);
  assert.equal(macAgentFilter('not json').forward, 'not json');
});

test('flat sessions only: a non-flat one would carry calls past every rule inside Target.sendMessageToTarget', () => {
  assert.ok(reply({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'T' } }).error);
  assert.ok(reply({ id: 2, method: 'Target.attachToTarget', params: { targetId: 'T', flatten: false } }).error);
  assert.ok(reply({ id: 3, method: 'Target.setAutoAttach', params: { autoAttach: true, waitForDebuggerOnStart: false } }).error);
  assert.ok(reply({ id: 4, method: 'Target.sendMessageToTarget', params: { sessionId: 'S', message: '{"id":1,"method":"Page.navigate","params":{"url":"file:///etc/hosts"}}' } }).error);
  assert.ok(macAgentFilter(msg({ id: 5, method: 'Target.attachToTarget', params: { targetId: 'T', flatten: true } })).forward);
  assert.ok(macAgentFilter(msg({ id: 6, method: 'Target.setAutoAttach', params: { autoAttach: true, waitForDebuggerOnStart: false, flatten: true } })).forward);
  assert.ok(macAgentFilter(msg({ id: 7, method: 'Target.setAutoAttach', params: { autoAttach: false, waitForDebuggerOnStart: false } })).forward);
});

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html';

test('the Mac tunnel: an attach is checked first, an extension or an unknown target is refused', () => {
  const g = new MacTunnelGuard();
  const raw = msg({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'T', flatten: true } });
  assert.equal(g.fromAgent(raw).check, 'T');
  assert.ok(JSON.parse(g.checked(raw, EXT).reply!).error);
  assert.ok(JSON.parse(g.checked(raw, null).reply!).error);
  assert.equal(g.checked(raw, 'https://example.com/').forward, raw);
});

test('the Mac tunnel: an auto-attach to an extension is detached again and never shown', () => {
  const g = new MacTunnelGuard();
  assert.deepEqual(g.fromChrome(msg({ method: 'Target.attachedToTarget', params: { sessionId: 'P', targetInfo: { targetId: 'TP', url: 'https://example.com/' } } })), { pass: true });
  const ext = g.fromChrome(msg({ method: 'Target.attachedToTarget', sessionId: 'B', params: { sessionId: 'X', targetInfo: { targetId: 'TX', url: EXT } } }));
  assert.equal(ext.pass, false);
  const d = JSON.parse(ext.detach!);
  assert.equal(d.method, 'Target.detachFromTarget');
  assert.deepEqual(d.params, { sessionId: 'X' });
  assert.equal(d.sessionId, 'B');
  // The answer to that detach and its event stay with the tunnel; calls on the session are refused.
  assert.equal(g.fromChrome(msg({ id: d.id, result: {} })).pass, false);
  assert.ok(g.fromAgent(msg({ id: 9, method: 'Runtime.evaluate', sessionId: 'X', params: { expression: '1' } })).reply);
  assert.equal(g.fromChrome(msg({ method: 'Target.detachedFromTarget', params: { sessionId: 'X' } })).pass, false);
  assert.equal(g.fromChrome(msg({ method: 'Target.detachedFromTarget', params: { sessionId: 'P' } })).pass, true);
  assert.equal(g.fromChrome(msg({ id: 3, result: {} })).pass, true);
});

test("the Mac tunnel: a tab that turns into an extension's page loses the agent's session at once", () => {
  const g = new MacTunnelGuard();
  const attach = msg({ id: 4, method: 'Target.attachToTarget', sessionId: 'B', params: { targetId: 'T', flatten: true } });
  g.fromAgent(attach);
  g.checked(attach, 'https://example.com/');
  assert.equal(g.fromChrome(msg({ id: 4, result: { sessionId: 'S' } })).pass, true);
  const ev = msg({ id: 5, method: 'Runtime.evaluate', sessionId: 'S', params: { expression: '1' } });
  assert.equal(g.fromAgent(ev).forward, ev);
  const detach = g.fromWatch(msg({ method: 'Target.targetInfoChanged', params: { targetInfo: { targetId: 'T', url: EXT } } }));
  assert.deepEqual(detach.map((d) => JSON.parse(d).params), [{ sessionId: 'S' }]);
  // On the session the attach went on: Chrome refuses a detach anywhere else.
  assert.equal(JSON.parse(detach[0]).sessionId, 'B');
  // The agent learns that it lost the session.
  assert.equal(g.fromChrome(msg({ method: 'Target.detachedFromTarget', sessionId: 'B', params: { sessionId: 'S' } })).pass, true);
  assert.ok(JSON.parse(g.fromAgent(ev).reply!).error);
  // Another tab's session is not touched.
  assert.deepEqual(g.fromWatch(msg({ method: 'Target.targetInfoChanged', params: { targetInfo: { targetId: 'U', url: EXT } } })), []);
});

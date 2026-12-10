import assert from 'node:assert/strict';
import http from 'node:http';
import { after, beforeEach, test } from 'node:test';
import {
  canAccessShare,
  canManageShare,
  createShare,
  deleteShare,
  forwardHeaders,
  getShare,
  listShares,
  parseShareDeepLink,
  parseSharePath,
  proxyShare,
  resetShareCache,
  shareDeepLink,
  sharePath,
  validSharePort,
} from './meshshare.ts';

beforeEach(() => {
  resetShareCache();
  for (const s of listShares(null, false)) deleteShare(s.id, null, false, true);
});

after(() => {
  for (const s of listShares(null, false)) deleteShare(s.id, null, false, true);
});

test('port validation rejects privileged and blocked Taskdesk ports', () => {
  assert.equal(validSharePort(5173, [5270, 5272]), true);
  assert.equal(validSharePort(80, [5270]), false);
  assert.equal(validSharePort(5270, [5270, 5272]), false);
  assert.equal(validSharePort(70000), false);
  assert.equal(validSharePort('abc'), false);
});

test('share path and deep link parsing', () => {
  const id = '0123456789abcdef';
  assert.deepEqual(parseSharePath(`/s/${id}`), { id, rest: '/' });
  assert.deepEqual(parseSharePath(`/s/${id}/app/view`), { id, rest: '/app/view' });
  assert.equal(parseSharePath('/s/bad!id/'), null);
  assert.equal(parseSharePath('/api/mesh'), null);

  assert.equal(parseShareDeepLink(shareDeepLink(id)), id);
  assert.equal(parseShareDeepLink('taskdesk://join?control=https://example.com'), null);
  assert.equal(sharePath(id), `/s/${id}/`);
});

test('scoping: owner only vs named people in multiplayer, and delete permissions', () => {
  const own = createShare({ port: 5173, label: 'Vite', owner: 'alice' });
  assert.equal(canAccessShare(own, 'alice', true), true);
  assert.equal(canAccessShare(own, 'bob', true), false);
  assert.equal(canAccessShare(own, null, true), false);
  assert.equal(canAccessShare(own, null, false), true);

  const shared = createShare({ port: 5173, label: 'Vite shared', owner: 'alice', people: ['bob', 'alice'] });
  assert.equal(shared.id, own.id, 'reuses share on same owner+port');
  assert.deepEqual(shared.people, ['bob']);
  assert.equal(canAccessShare(shared, 'bob', true), true);
  assert.equal(canAccessShare(shared, 'carol', true), false);
  assert.deepEqual(listShares('bob', true).map((s) => s.id), [shared.id]);
  assert.deepEqual(listShares('carol', true), []);

  assert.equal(canManageShare(shared, 'bob', true, false), false);
  assert.equal(deleteShare(shared.id, 'bob', true, false), 'forbidden');
  assert.equal(deleteShare(shared.id, 'alice', true, false), 'deleted');
  assert.equal(getShare(shared.id), undefined);
});

test('forwardHeaders strips Taskdesk credentials and hop-by-hop headers', () => {
  const h = forwardHeaders(
    {
      authorization: 'Bearer secret',
      cookie: 'session=abc',
      'x-taskdesk-net': 'proxy-secret',
      'tailscale-user-login': 'alice@taskdesk.invalid',
      accept: 'text/html',
      connection: 'keep-alive',
    },
    5173,
  );
  assert.equal(h.authorization, undefined);
  assert.equal(h.cookie, undefined);
  assert.equal(h['x-taskdesk-net'], undefined);
  assert.equal(h['tailscale-user-login'], undefined);
  assert.equal(h.connection, undefined);
  assert.equal(h.accept, 'text/html');
  assert.equal(h.host, '127.0.0.1:5173');
});

test('proxyShare forwards HTTP requests to 127.0.0.1:<port> and rewrites redirects', async () => {
  const seen: { path?: string; auth?: string } = {};
  const upstream = http.createServer((req, res) => {
    seen.path = req.url;
    seen.auth = req.headers.authorization;
    if (req.url === '/redir') {
      res.writeHead(302, { location: '/next' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`hello ${req.url}`);
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;

  const share = createShare({ port: upPort, label: 'Demo', owner: 'alice' });

  const front = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const parsed = parseSharePath(u.pathname);
    if (!parsed) return res.writeHead(404).end();
    proxyShare(req, res, share, parsed.rest, u.search);
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const frontPort = (front.address() as { port: number }).port;

  try {
    const r1 = await fetch(`http://127.0.0.1:${frontPort}/s/${share.id}/hello?x=1`, {
      headers: { authorization: 'Bearer should-not-leak' },
    });
    assert.equal(r1.status, 200);
    assert.equal(await r1.text(), 'hello /hello?x=1');
    assert.equal(seen.auth, undefined, 'Taskdesk authorization header must not leak upstream');

    const r2 = await fetch(`http://127.0.0.1:${frontPort}/s/${share.id}/redir`, { redirect: 'manual' });
    assert.equal(r2.status, 302);
    assert.equal(r2.headers.get('location'), `/s/${share.id}/next`);
  } finally {
    front.close();
    upstream.close();
  }
});

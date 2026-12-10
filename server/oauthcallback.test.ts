import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { publicHost, signinResultPage } from './routes/connectors.ts';
import { callbackUrl, finishCallback, isMeshHost, loopbackCallback, loopbackRedirect, rememberSignin, takeSignin } from './oauthcallback.ts';

test('only http://localhost callbacks on a free port are opened', () => {
  assert.ok('url' in callbackUrl('http://localhost:54123/callback?code=abc&state=x'));
  assert.ok('url' in callbackUrl(' http://127.0.0.1:33418/oauth/callback?code=1 '));
  for (const bad of [
    'https://localhost:54123/callback',
    'http://example.com:54123/callback',
    'http://10.0.0.5:54123/callback',
    'http://localhost/callback',
    'http://localhost:22/x',
    'http://localhost:5270/api/tasks',
    'http://localhost:5272/x',
    'http://user:pw@localhost:54123/callback',
    'file:///etc/passwd',
    'not a url',
  ])
    assert.ok('error' in callbackUrl(bad), bad);
});

test('finishCallback opens the address here and says how it went, without the page', async () => {
  let got = '';
  const srv = http.createServer((req, res) => {
    got = req.url ?? '';
    res.writeHead(req.url?.includes('bad') ? 400 : 200, { 'content-type': 'text/plain' });
    res.end('secret page body');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  try {
    const ok = await finishCallback(`http://localhost:${port}/callback?code=abc`);
    assert.equal(ok.ok, true);
    assert.equal(got, '/callback?code=abc');
    assert.doesNotMatch(ok.message, /secret/);
    const bad = await finishCallback(`http://127.0.0.1:${port}/bad`);
    assert.equal(bad.ok, false);
    assert.match(bad.message, /400/);
  } finally {
    srv.close();
  }
  const gone = await finishCallback(`http://127.0.0.1:${port}/callback`);
  assert.equal(gone.ok, false);
});

test('gateway sign-in: the redirect and the callback address the kit gets', async () => {
  const { gatewayRedirect, gatewayCallback } = await import('./oauthcallback.ts');
  assert.equal(gatewayRedirect('TD.example.com', 'alice', 'notion'), 'https://td.example.com/oauth/cb/alice/notion');
  for (const [h, p, c] of [
    ['td.example.com/x', 'alice', 'notion'],
    ['taskdesk.mesh.internal', 'alice', 'cloudflare'],
    ['mybox.mesh.internal', 'alice', 'cloudflare'],
    ['mesh.internal', 'alice', 'cloudflare'],
    ['td.example.com', '../bob', 'notion'],
    ['td.example.com', 'alice', 'no/tion'],
    ['', 'alice', 'notion'],
  ])
    assert.equal(gatewayRedirect(h, p, c), null, `${h} ${p} ${c}`);
  assert.deepEqual(gatewayCallback('td.example.com', '/oauth/cb/alice/notion', '?code=abc&state=xyz'), {
    person: 'alice',
    connector: 'notion',
    url: 'https://td.example.com/oauth/cb/alice/notion?code=abc&state=xyz',
  });
  assert.ok(gatewayCallback('td.example.com', '/oauth/cb/alice/notion', '?error=access_denied&state=xyz'));
  assert.equal(gatewayCallback('td.example.com', '/oauth/cb/alice/notion', '?code=abc'), null);
  assert.equal(gatewayCallback('td.example.com', '/oauth/cb/alice', '?code=abc&state=x'), null);
  assert.equal(gatewayCallback('td.example.com', '/oauth/cb/alice/notion/extra', '?code=abc&state=x'), null);
  assert.equal(gatewayCallback('td.example.com', '/oauth/cb/%E0%A4%A/notion', '?code=abc&state=x'), null);
});

test('takeSignin: only the answer to a sign-in started for that person and connector, once, within 15 min', () => {
  const t0 = 1_000_000;
  rememberSignin('https://provider.example.com/authorize?client_id=x&state=s1', 'alice', 'notion', t0);
  const cb = 'https://td.example.com/oauth/cb/alice/notion?code=abc&state=s1';
  assert.equal(takeSignin('https://td.example.com/oauth/cb/bob/notion?code=abc&state=s1', 'bob', 'notion', t0), false);
  // A wrong guess used up the state: the person starts again.
  rememberSignin('https://provider.example.com/authorize?state=s2', 'alice', 'notion', t0);
  assert.equal(takeSignin('https://td.example.com/oauth/cb/alice/linear?code=abc&state=s2', 'alice', 'linear', t0), false);
  rememberSignin('https://provider.example.com/authorize?state=s3', 'alice', 'notion', t0);
  assert.equal(takeSignin(cb.replace('s1', 's3'), 'alice', 'notion', t0 + 60_000), true);
  assert.equal(takeSignin(cb.replace('s1', 's3'), 'alice', 'notion', t0 + 60_000), false);
  rememberSignin('https://provider.example.com/authorize?state=s4', 'alice', 'notion', t0);
  assert.equal(takeSignin(cb.replace('s1', 's4'), 'alice', 'notion', t0 + 16 * 60_000), false);
  assert.equal(takeSignin('https://td.example.com/oauth/cb/alice/notion?code=abc', 'alice', 'notion', t0), false);
  rememberSignin('https://provider.example.com/authorize', 'alice', 'notion', t0);
  assert.equal(takeSignin('https://td.example.com/oauth/cb/alice/notion?code=abc&state=', 'alice', 'notion', t0), false);
});

test('signinResultPage: says how a server-browser sign-in went, in the title too, and escapes', () => {
  assert.match(signinResultPage('notion', true), /<title>Signed in to notion<\/title>/);
  const bad = signinResultPage('<x>', false, 'code "expired" & <b>');
  assert.match(bad, /<title>Sign-in to &#60;x&#62; failed<\/title>/);
  assert.match(bad, /code &#34;expired&#34; &#38; &#60;b&#62;/);
  assert.doesNotMatch(bad, /<b>|<x>/);
});

test('isMeshHost and publicHost: never pick a mesh-internal name for a browser OAuth redirect', () => {
  assert.equal(isMeshHost('taskdesk.mesh.internal'), true);
  assert.equal(isMeshHost('MyBox.Mesh.Internal'), true);
  assert.equal(isMeshHost('mesh.internal'), true);
  assert.equal(isMeshHost('custom.internal', 'custom.internal'), true);
  assert.equal(isMeshHost('td.example.com', 'taskdesk.mesh.internal'), false);
  assert.equal(isMeshHost('box.tailxxxx.ts.net', 'taskdesk.mesh.internal'), false);

  const fakeReq = (host: string) => ({ headers: { host }, socket: {} }) as unknown as http.IncomingMessage;
  const hybridEnv: NodeJS.ProcessEnv = {
    TASKDESK_MODE: 'server',
    TASKDESK_PUBLIC_HOSTS: 'box.tailxxxx.ts.net,taskdesk.mesh.internal',
    TASKDESK_MESH_CONTROL: 'https://mesh.example.com',
    TASKDESK_MESH_NAME: 'taskdesk.mesh.internal',
  };
  assert.equal(publicHost(fakeReq('taskdesk.mesh.internal'), hybridEnv), 'box.tailxxxx.ts.net');
  assert.equal(publicHost(fakeReq('box.tailxxxx.ts.net'), hybridEnv), 'box.tailxxxx.ts.net');

  const meshOnlyEnv: NodeJS.ProcessEnv = {
    TASKDESK_MODE: 'server',
    TASKDESK_PUBLIC_HOSTS: 'taskdesk.mesh.internal',
    TASKDESK_MESH_CONTROL: 'https://mesh.example.com',
    TASKDESK_MESH_NAME: 'taskdesk.mesh.internal',
  };
  assert.equal(publicHost(fakeReq('taskdesk.mesh.internal'), meshOnlyEnv), null);
});

test('loopbackRedirect and loopbackCallback: only 127.0.0.1:<free-port>/oauth/cb', () => {
  assert.equal(loopbackRedirect('http://127.0.0.1:43210/oauth/cb'), 'http://127.0.0.1:43210/oauth/cb');
  for (const bad of [
    'https://127.0.0.1:43210/oauth/cb',
    'http://localhost:43210/oauth/cb',
    'http://[::1]:43210/oauth/cb',
    'http://evil.example.com:43210/oauth/cb',
    'http://127.0.0.1:5270/oauth/cb',
    'http://127.0.0.1:5272/oauth/cb',
    'http://127.0.0.1:80/oauth/cb',
    'http://127.0.0.1/oauth/cb',
    'http://127.0.0.1:43210/other',
    'http://127.0.0.1:43210/oauth/cb?x=1',
    'http://127.0.0.1:43210/oauth/cb#frag',
    'http://user:pw@127.0.0.1:43210/oauth/cb',
    'not a url',
  ])
    assert.equal(loopbackRedirect(bad), null, bad);

  assert.equal(loopbackCallback('http://127.0.0.1:43210/oauth/cb?code=abc&state=s1'), 'http://127.0.0.1:43210/oauth/cb?code=abc&state=s1');
  assert.equal(loopbackCallback('http://127.0.0.1:43210/oauth/cb?error=access_denied&state=s1'), 'http://127.0.0.1:43210/oauth/cb?error=access_denied&state=s1');
  assert.equal(loopbackCallback('http://127.0.0.1:43210/oauth/cb?code=abc'), null);
  assert.equal(loopbackCallback('http://127.0.0.1:43210/oauth/cb?state=s1'), null);
  assert.equal(loopbackCallback('https://evil.example.com/oauth/cb?code=abc&state=s1'), null);
});

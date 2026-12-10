const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createCallbackServer, resultPage } = require('./oauthcallback.cjs');

function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('resultPage escapes connector name and error text', () => {
  assert.match(resultPage('cloudflare', true, ''), /<title>Signed in to cloudflare<\/title>/);
  const bad = resultPage('<x>', false, 'bad "err" & <b>');
  assert.match(bad, /<title>Sign-in to &#60;x&#62; failed<\/title>/);
  assert.match(bad, /bad &#34;err&#34; &#38; &#60;b&#62;/);
  assert.doesNotMatch(bad, /<b>|<x>/);
});

test('createCallbackServer validates host/path/query, finishes once, notifies, and closes', async () => {
  const finished = [];
  const done = [];
  const srv = await createCallbackServer({
    connector: 'cloudflare',
    onFinish: async (url) => {
      finished.push(url);
      return { ok: true };
    },
    onDone: (r) => done.push(r),
  });
  try {
    assert.equal(srv.redirect, `http://127.0.0.1:${srv.port}/oauth/cb`);
    // Wrong Host (DNS rebinding guard)
    const wrongHost = await get(srv.port, '/oauth/cb?code=c&state=s', { host: 'evil.example.com' });
    assert.equal(wrongHost.status, 421);
    // Wrong path
    const wrongPath = await get(srv.port, '/other?code=c&state=s');
    assert.equal(wrongPath.status, 404);
    // Incomplete query
    const missingState = await get(srv.port, '/oauth/cb?code=c');
    assert.equal(missingState.status, 400);
    assert.equal(finished.length, 0);

    // Valid callback
    const ok = await get(srv.port, '/oauth/cb?code=abc&state=s1');
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(ok.headers['referrer-policy'], 'no-referrer');
    assert.match(ok.body, /<title>Signed in to cloudflare<\/title>/);
    assert.deepEqual(finished, [`http://127.0.0.1:${srv.port}/oauth/cb?code=abc&state=s1`]);
    assert.deepEqual(done, [{ name: 'cloudflare', ok: true, error: '' }]);
  } finally {
    srv.close();
  }
});

test('createCallbackServer surfaces finish errors cleanly', async () => {
  const done = [];
  const srv = await createCallbackServer({
    connector: 'cloudflare',
    onFinish: async () => ({ ok: false, error: 'State <expired>' }),
    onDone: (r) => done.push(r),
  });
  try {
    const res = await get(srv.port, '/oauth/cb?code=abc&state=s1');
    assert.equal(res.status, 400);
    assert.match(res.body, /Sign-in to cloudflare failed/);
    assert.match(res.body, /State &#60;expired&#62;/);
    assert.deepEqual(done, [{ name: 'cloudflare', ok: false, error: 'State <expired>' }]);
  } finally {
    srv.close();
  }
});

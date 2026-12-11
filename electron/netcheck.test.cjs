const test = require('node:test');
const assert = require('node:assert/strict');
const n = require('./netcheck.cjs');

test('verdict: the server answers wins', () => {
  assert.equal(n.verdictOf({ network: true, dns: false, internet: false, ping: false, server: true }), 'ok');
});

test('verdict: no interface is offline', () => {
  assert.equal(n.verdictOf({ network: false, dns: null, internet: null, ping: null, server: false }), 'offline');
});

test('verdict: a Wi-Fi without internet', () => {
  assert.equal(n.verdictOf({ network: true, dns: false, internet: false, ping: false, server: false }), 'nointernet');
  assert.equal(n.verdictOf({ network: true, dns: true, internet: false, ping: false, server: false }), 'nointernet');
});

test('verdict: a sign-in page', () => {
  assert.equal(n.verdictOf({ network: true, dns: true, internet: 'portal', ping: false, server: false }), 'portal');
});

test('verdict: DNS dead, line alive', () => {
  assert.equal(n.verdictOf({ network: true, dns: false, internet: false, ping: true, server: false }), 'dns');
});

test('verdict: internet works, only the server is gone', () => {
  assert.equal(n.verdictOf({ network: true, dns: true, internet: true, ping: false, server: false }), 'server');
  assert.equal(n.verdictOf({ network: true, dns: true, internet: true, ping: true, server: null }), 'server');
});

test('report has a row per check', () => {
  const r = n.reportOf({ network: true, dns: true, internet: 'portal', ping: null, server: false }, 1);
  assert.equal(r.title, 'This Wi-Fi wants you to sign in');
  assert.deepEqual(
    r.checks.map((c) => `${c.id}:${c.state}`),
    ['network:ok', 'dns:ok', 'internet:fail', 'ping:skip', 'server:fail'],
  );
});

test('ping arguments per platform', () => {
  assert.deepEqual(n.pingArgs('win32'), ['ping', ['-n', '1', '-w', '2000', '1.1.1.1']]);
  assert.equal(n.pingArgs('darwin')[0], '/sbin/ping');
  assert.deepEqual(n.pingArgs('linux')[1], ['-c', '1', '-W', '2', '1.1.1.1']);
});

test('internet check: 204 ok, other status is a portal, error is none', async () => {
  assert.equal(await n.checkInternet(async () => ({ status: 204 })), true);
  assert.equal(await n.checkInternet(async () => ({ status: 302 })), 'portal');
  assert.equal(await n.checkInternet(async () => { throw new Error('ENOTFOUND'); }), false);
});

test('ping check reads the exit code', async () => {
  assert.equal(await n.checkPing((_c, _a, _o, cb) => cb(null), 'linux'), true);
  assert.equal(await n.checkPing((_c, _a, _o, cb) => cb(new Error('100% loss')), 'linux'), false);
});

test('runChecks: offline skips the rest', async () => {
  let ran = false;
  const r = await n.runChecks({ online: false, dnsCheck: async () => ((ran = true), true) });
  assert.equal(r.verdict, 'offline');
  assert.equal(ran, false);
});

test('runChecks: all checks together', async () => {
  const r = await n.runChecks({
    online: true,
    server: async () => false,
    dnsCheck: async () => true,
    internetCheck: async () => true,
    pingCheck: async () => true,
  });
  assert.equal(r.verdict, 'server');
  assert.ok(r.checks.every((c) => c.state === (c.id === 'server' ? 'fail' : 'ok')));
});

test('runChecks: a server check that throws counts as down', async () => {
  const r = await n.runChecks({
    online: true,
    server: () => { throw new Error('x'); },
    dnsCheck: async () => false,
    internetCheck: async () => false,
    pingCheck: async () => false,
  });
  assert.equal(r.verdict, 'nointernet');
});

const up = { network: true, dns: true, internet: true, ping: true };

test('server reasons: each failure has its own words', () => {
  const t = (server) => n.reportOf({ ...up, server });
  assert.equal(t({ ok: false, reason: 'tailscale', tailscale: false }).title, 'Tailscale is off on this computer');
  assert.equal(t({ ok: false, reason: 'refused' }).title, 'The server refuses the connection');
  assert.equal(t({ ok: false, reason: 'http', status: 502 }).title, 'The server has a problem (HTTP 502)');
  assert.equal(t({ ok: false, reason: 'timeout' }).reason, 'timeout');
  assert.equal(t({ ok: true }).verdict, 'ok');
  assert.equal(t({ ok: true }).title, 'Live connection lost');
  assert.ok(t({ ok: false, reason: 'tailscale', tailscale: false }).checks.some((c) => c.id === 'tailscale' && c.state === 'fail'));
});

test('error codes sort into reasons', () => {
  const e = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
  assert.equal(n.reasonOfError(e('ENOTFOUND')), 'name');
  assert.equal(n.reasonOfError(e('ECONNREFUSED')), 'refused');
  assert.equal(n.reasonOfError(e('CERT_HAS_EXPIRED')), 'tls');
  assert.equal(n.reasonOfError(e('UND_ERR_CONNECT_TIMEOUT')), 'timeout');
  assert.equal(n.reasonOfError(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
});

test('tailnet addresses', () => {
  assert.ok(n.onTailnet('host.tailXXXX.ts.net'));
  assert.ok(n.onTailnet('100.64.0.5'));
  assert.ok(!n.onTailnet('203.0.113.5'));
  assert.ok(!n.onTailnet('taskdesk.example.com'));
  assert.ok(n.hasTailnetAddress({ utun4: [{ family: 'IPv4', address: '100.64.0.9' }] }));
  assert.ok(!n.hasTailnetAddress({ en0: [{ family: 'IPv4', address: '192.0.2.4' }] }));
});

test('probeServer: a tailnet server without a tailnet address here is Tailscale off', async () => {
  const fail = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const r = await n.probeServer({ url: 'https://srv.tailxxxx.ts.net', fetchFn: fail, ifaces: { en0: [{ family: 'IPv4', address: '192.0.2.4' }] } });
  assert.deepEqual(r, { ok: false, reason: 'tailscale', tailscale: false });
  const on = await n.probeServer({ url: 'https://srv.tailxxxx.ts.net', fetchFn: fail, ifaces: { utun: [{ family: 'IPv4', address: '100.64.0.9' }] } });
  assert.equal(on.reason, 'name');
});

test('probeServer: refused, HTTP error, ok, mesh helper down', async () => {
  const refused = async () => { throw Object.assign(new TypeError('x'), { cause: { code: 'ECONNREFUSED' } }); };
  assert.equal((await n.probeServer({ url: 'https://taskdesk.example.com', fetchFn: refused })).reason, 'refused');
  assert.deepEqual(await n.probeServer({ url: 'https://taskdesk.example.com', fetchFn: async () => ({ status: 503 }) }), { ok: false, reason: 'http', status: 503, tailscale: null });
  assert.equal((await n.probeServer({ url: 'https://taskdesk.example.com', fetchFn: async () => ({ status: 200 }) })).ok, true);
  const mesh = await n.probeServer({ url: 'http://127.0.0.1:5999', mesh: true, ensureMesh: async () => { throw new Error('no helper'); } });
  assert.deepEqual(mesh, { ok: false, reason: 'mesh' });
});

// A fake node:dns that records how it was asked: `lookup` is the system resolver, `Resolver` asks the servers directly.
function fakeDns({ lookup = async () => [{ address: '192.0.2.1', family: 4 }], resolve4 = async () => ['192.0.2.1'] } = {}) {
  const asked = [];
  return {
    asked,
    promises: {
      lookup: async (...a) => (asked.push('lookup'), lookup(...a)),
      Resolver: class { resolve4(...a) { asked.push('direct'); return resolve4(...a); } },
    },
  };
}

test('DNS check on macOS asks only the system resolver, never a DNS server directly (#1307: Local Network alert)', async () => {
  assert.equal(n.dnsMode('darwin'), 'system');
  const ok = fakeDns();
  assert.equal(await n.checkDns(ok, 'darwin'), true);
  assert.deepEqual(ok.asked, ['lookup']);
  const fail = fakeDns({ lookup: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); } });
  assert.equal(await n.checkDns(fail, 'darwin'), false);
  assert.deepEqual(fail.asked, ['lookup']);
  assert.equal(await n.checkDns(fakeDns({ lookup: async () => [] }), 'darwin'), false);
});

test('DNS check on Windows and Linux still asks the DNS servers themselves (no OS cache)', async () => {
  for (const platform of ['win32', 'linux']) {
    assert.equal(n.dnsMode(platform), 'direct');
    const ok = fakeDns();
    assert.equal(await n.checkDns(ok, platform), true);
    assert.deepEqual(ok.asked, ['direct']);
    const fail = fakeDns({ resolve4: async () => { throw Object.assign(new Error('x'), { code: 'ETIMEOUT' }); } });
    assert.equal(await n.checkDns(fail, platform), false);
  }
});

test('disableAsyncDns turns off Chromium AsyncDns on macOS and merges existing disable-features (#1370)', () => {
  const mk = (initial = '') => {
    const calls = [];
    let current = initial;
    return {
      calls,
      getSwitchValue: (k) => (k === 'disable-features' ? current : ''),
      appendSwitch: (k, v) => {
        calls.push([k, v]);
        if (k === 'disable-features') current = v;
      },
    };
  };

  // Fresh commandLine on macOS: sets disable-features=AsyncDns.
  const fresh = mk();
  assert.equal(n.disableAsyncDns(fresh, 'darwin'), true);
  assert.deepEqual(fresh.calls, [['disable-features', 'AsyncDns']]);

  // Existing disable-features on macOS: merges without dropping existing features.
  const merged = mk('FeatureA, FeatureB');
  assert.equal(n.disableAsyncDns(merged, 'darwin'), true);
  assert.deepEqual(merged.calls, [['disable-features', 'FeatureA,FeatureB,AsyncDns']]);

  // Already includes AsyncDns: idempotent no-op.
  assert.equal(n.disableAsyncDns(merged, 'darwin'), false);
  assert.equal(merged.calls.length, 1);

  // Windows and Linux: untouched.
  for (const platform of ['win32', 'linux']) {
    const other = mk('FeatureA');
    assert.equal(n.disableAsyncDns(other, platform), false);
    assert.deepEqual(other.calls, []);
  }
});

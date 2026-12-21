// Phone codes typed by hand (server/paircodes.ts): once, until the link expires, gone with its used key, one per
// person, wrong tries limited per address (IPv6 per /64) without a global lock.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { askerKey, dropPairCodes, makePairCode, pairCodeCount, resetPairCodes, takePairCode, wrongAddressCount } from './paircodes.ts';

const LINK = 'taskdesk://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk%3A5272&key=k&token=t';
const unused = async () => false;
const T0 = 1_000_000;
const until = T0 + 30 * 60_000;
const status = (r: { ok: boolean; status?: number }) => (r.ok ? 200 : r.status);
beforeEach(() => resetPairCodes());

test('a code gives its link once, typed any way', async () => {
  const shown = makePairCode(LINK, until, 'td-alice', '7', T0)!;
  assert.match(shown, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  const typed = ` ${shown.toLowerCase().replace(/-/g, ' ')} `;
  assert.deepEqual(await takePairCode(typed, '192.0.2.1', unused, T0 + 1000), { ok: true, link: LINK });
  assert.equal(status(await takePairCode(shown, '192.0.2.1', unused, T0 + 2000)), 404);
});

test('an expired code is gone', async () => {
  const shown = makePairCode(LINK, T0 + 60_000, 'td-alice', '7', T0)!;
  assert.equal(status(await takePairCode(shown, '192.0.2.1', unused, T0 + 60_000)), 404);
});

test('S2: a code whose network key was used (the QR code was scanned) is gone', async () => {
  const asked: string[] = [];
  const shown = makePairCode(LINK, until, 'td-alice', '7', T0)!;
  const r = await takePairCode(shown, '192.0.2.1', async (k) => (asked.push(k), true), T0);
  assert.equal(status(r), 404);
  assert.deepEqual(asked, ['7']);
  assert.equal(pairCodeCount(), 0);
});

test('S2/S3: a new phone code of the same person replaces the old; the closed box drops it; others keep theirs', async () => {
  const first = makePairCode(LINK, until, 'td-alice', '1', T0)!;
  const second = makePairCode(LINK, until, 'td-alice', '2', T0)!;
  const bobs = makePairCode(LINK, until, 'td-bob', '3', T0)!;
  assert.equal(pairCodeCount(), 2);
  assert.equal(status(await takePairCode(first, '192.0.2.1', unused, T0)), 404);
  dropPairCodes('td-alice');
  assert.equal(status(await takePairCode(second, '192.0.2.1', unused, T0)), 404);
  assert.equal(status(await takePairCode(bobs, '192.0.2.1', unused, T0)), 200);
  // Many clicks of one person never hold more than one code.
  for (let i = 0; i < 50; i++) makePairCode(LINK, until, 'td-carol', String(i), T0);
  assert.equal(pairCodeCount(), 1);
});

test('wrong tries: 10 per address, then 429 with the rest of the window as Retry-After', async () => {
  const shown = makePairCode(LINK, until, 'td-alice', '7', T0)!;
  for (let i = 0; i < 10; i++) assert.equal(status(await takePairCode('0000-0000-0000', '192.0.2.1', unused, T0)), 404);
  const blocked = await takePairCode(shown, '192.0.2.1', unused, T0 + 60_000);
  assert.equal(status(blocked), 429);
  assert.equal(!blocked.ok && blocked.retryAfter, 540);
  // Ten minutes after the first wrong try the address may try again.
  assert.deepEqual(await takePairCode(shown, '192.0.2.1', unused, T0 + 10 * 60_000), { ok: true, link: LINK });
});

test('S1: wrong tries from many addresses lock nobody else out', async () => {
  const shown = makePairCode(LINK, until, 'td-alice', '7', T0)!;
  for (let i = 0; i < 2000; i++) await takePairCode('0000-0000-0000', `10.${i >> 8}.${i & 255}.1`, unused, T0);
  assert.deepEqual(await takePairCode(shown, '203.0.113.9', unused, T0), { ok: true, link: LINK });
});

test('S1: IPv6 counts per /64, so new addresses in the same network get no fresh tries', async () => {
  for (let i = 1; i <= 10; i++) await takePairCode('0000-0000-0000', `2001:db8:1:2::${i.toString(16)}`, unused, T0);
  assert.equal(status(await takePairCode('0000-0000-0000', '2001:db8:1:2:ffff:1:2:3', unused, T0)), 429);
  assert.equal(status(await takePairCode('0000-0000-0000', '2001:db8:1:3::1', unused, T0)), 404);
  assert.equal(askerKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(askerKey('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(askerKey('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(askerKey('::ffff:c000:0201'), '192.0.2.1');
  assert.equal(askerKey('0:0:0:0:0:ffff:c633:6401'), '198.51.100.1');
  assert.equal(askerKey('192.0.2.1'), '192.0.2.1');
});

test('N3: the list of addresses with wrong tries drops its oldest first, never all at once', async () => {
  const filler = (i: number) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
  for (let i = 0; i < 50_000; i++) await takePairCode('0000-0000-0000', filler(i), unused, T0);
  for (let i = 0; i < 9; i++) await takePairCode('0000-0000-0000', '192.0.2.201', unused, T0 + 1);
  for (let i = 50_000; i < 50_100; i++) await takePairCode('0000-0000-0000', filler(i), unused, T0 + 2);
  assert.ok(wrongAddressCount() <= 50_001, String(wrongAddressCount()));
  assert.ok(wrongAddressCount() >= 50_000, String(wrongAddressCount()));
  // A newer address keeps its count (a clear() would have given it 10 fresh tries).
  assert.equal(status(await takePairCode('0000-0000-0000', '192.0.2.201', unused, T0 + 3)), 404);
  assert.equal(status(await takePairCode('0000-0000-0000', '192.0.2.201', unused, T0 + 3)), 429);
});

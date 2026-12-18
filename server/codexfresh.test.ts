// Own Codex logins are renewed before Codex's 8 days, so a shared copy never renews the single-use refresh token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-codexfresh-'));
const { needsRenewal, freshRound, freshBeforeCopy, renewNow, resetCodexFresh, FRESH_DAYS, COPY_DAYS } = await import('./codexfresh.ts');
const { readAuthEvents } = await import('./authevents.ts');

const DAY = 864e5;
const now = Date.now();
const own = (days: number | null) => ({ exists: true, hasRefreshToken: true, apiKey: false, lastRefresh: days === null ? null : now - days * DAY });

test('needsRenewal: only an own ChatGPT login whose last renewal is FRESH_DAYS old', () => {
  assert.equal(needsRenewal(own(FRESH_DAYS - 0.5), now), false);
  assert.equal(needsRenewal(own(FRESH_DAYS), now), true);
  assert.equal(needsRenewal(own(9), now), true);
  assert.equal(needsRenewal(own(null), now), true, 'no last_refresh: renew');
  assert.equal(needsRenewal({ ...own(9), authMode: 'apikey' }, now), false, 'an API key login has no refresh token to keep');
  assert.equal(needsRenewal({ ...own(9), apiKey: true, authMode: 'chatgpt' }, now), true, 'a ChatGPT login with an old exchanged key is still renewed');
  assert.equal(needsRenewal({ ...own(0), lastRefresh: now + DAY }, now), true, 'a time in the future: renew');
  assert.equal(needsRenewal(own(FRESH_DAYS), now, COPY_DAYS), false, 'the shared-turn check waits for COPY_DAYS');
  assert.equal(needsRenewal({ ...own(9), hasRefreshToken: false }, now), false);
  assert.equal(needsRenewal({ exists: false }, now), false, 'not signed in');
  assert.equal(needsRenewal({}, now), false, 'facts unreadable');
});

test('freshRound renews only the old logins, one after the other, and logs each result', async () => {
  resetCodexFresh();
  const files = new Map<string, Record<string, string | number | boolean | null>>([
    ['tim/codex', own(7)],
    ['tim/codex-2', own(2)],
    ['ann/codex', own(8.5)],
    ['ann/codex-2', own(10)],
  ]);
  const renewed: string[] = [];
  let open = 0;
  const done = await freshRound({
    targets: () => [...files.keys()].map((k) => ({ id: k.split('/')[1], kind: 'codex', person: k.split('/')[0] })),
    facts: async (t) => files.get(`${t.person}/${t.id}`)!,
    renew: async (t) => {
      assert.equal(open++, 0, 'one renewal at a time');
      const key = `${t.person}/${t.id}`;
      renewed.push(key);
      // ann/codex-2: Codex answers but writes nothing (a refused refresh): logged as failed.
      if (key !== 'ann/codex-2') files.set(key, { ...files.get(key)!, lastRefresh: now });
      open--;
      return true;
    },
    now: () => now,
  });
  assert.deepEqual(renewed, ['tim/codex', 'ann/codex', 'ann/codex-2']);
  assert.deepEqual(done, ['tim/codex', 'ann/codex']);
  const rows = readAuthEvents(now - DAY, now + DAY, null);
  assert.deepEqual(rows.map((r) => `${r.person}/${r.account} ${r.kind}`), ['tim/codex renewed', 'ann/codex renewed', 'ann/codex-2 renew_failed']);
  assert.equal(rows[0].detail?.ageDays, 7);
});

test('freshRound goes on after a failing check', async () => {
  resetCodexFresh();
  const done = await freshRound({
    targets: () => [{ id: 'codex', kind: 'codex', person: 'a' }, { id: 'codex', kind: 'codex', person: 'b' }],
    facts: async (t) => {
      if (t.person === 'a') throw new Error('wrapper refused');
      return own(9);
    },
    renew: async () => true,
    now: () => now,
  });
  assert.deepEqual(done, [], 'b renewed in Codex but the file did not move: not counted');
});

test('a failed login waits BACKOFF before the next try; a round never runs two renewals of one login', async () => {
  resetCodexFresh();
  let renews = 0;
  const deps = {
    targets: () => [{ id: 'codex-3', kind: 'codex', person: 'zed' }],
    facts: async () => own(9),
    renew: async () => (renews++, false),
    now: () => now,
  };
  await freshRound(deps);
  await freshRound(deps);
  assert.equal(renews, 1, 'second round skipped by the back-off');
  await freshRound({ ...deps, now: () => now + 7 * 3_600_000 });
  assert.equal(renews, 2, 'tried again after 6 h');
});

test('freshBeforeCopy renews the owner of a shared Codex login only at COPY_DAYS, once for parallel turns', async () => {
  resetCodexFresh();
  const owner = { linuxUser: 'td-owner' };
  let renews = 0;
  let age = 6.5;
  const deps = {
    targets: () => [],
    facts: async () => own(age),
    renew: async () => (renews++, (age = 0), true),
    now: () => now,
    personOf: (u: string) => (u === 'td-owner' ? 'owner' : undefined),
  };
  await freshBeforeCopy({ id: 'codex', kind: 'codex' }, owner.linuxUser, deps);
  assert.equal(renews, 0, '6.5 days: the copy is still younger than 8 days');
  age = 7.5;
  await Promise.all([freshBeforeCopy({ id: 'codex', kind: 'codex' }, owner.linuxUser, deps), freshBeforeCopy({ id: 'codex', kind: 'codex' }, owner.linuxUser, deps)]);
  assert.equal(renews, 1, 'two turns at once: one renewal');
});

test('freshBeforeCopy ignores other kinds and unknown owners', async () => {
  let called = 0;
  const deps = { targets: () => [], facts: async () => (called++, own(9)), renew: async () => true, now: () => now, personOf: () => undefined };
  await freshBeforeCopy({ id: 'antigravity', kind: 'antigravity' }, 'td-nobody', deps);
  await freshBeforeCopy({ id: 'codex', kind: 'codex' }, 'td-nobody', deps);
  assert.equal(called, 0);
});

test('renewNow (days=0) does not short-circuit on an in-flight age-gated freshRound for a young login', async () => {
  resetCodexFresh();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let age = 2; // younger than FRESH_DAYS (6), so freshRound will return false
  let renews = 0;
  let first = true;
  const deps = {
    targets: () => [{ id: 'codex', kind: 'codex' as const, person: 'owner' }],
    facts: async () => {
      if (first) {
        first = false;
        await gate;
      }
      return own(age);
    },
    renew: async () => (renews++, (age = 0), true),
    now: () => now,
  };
  const round = freshRound(deps);
  const broker = renewNow({ id: 'codex', kind: 'codex' }, 'owner', deps);
  release();
  const [done, ok] = await Promise.all([round, broker]);
  assert.deepEqual(done, []);
  assert.equal(ok, true, 'broker renewNow retries after the age-gated check returned false');
  assert.equal(renews, 1);
});

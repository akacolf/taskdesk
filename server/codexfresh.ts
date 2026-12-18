// Keeps every person's own Codex ChatGPT login fresh, so a copy of it never renews the token.
//
// A ChatGPT refresh token can be used once. Codex renews a login itself once its last renewal is 8 days old. A
// teammate's turn on a shared sign-in runs on a copy of the owner's auth.json (deploy/taskdesk-as --shared-from). If
// that copy renews, the owner's original holds a used refresh token. Both are then signed out: the owner at once, and
// the teammate when the next turn copies the used token back. So the service renews each own login here once it is
// FRESH_DAYS old, through Codex's own refresh (`account/read` with `refreshToken`, renewCodexLogin in providers.ts),
// and the copies always start younger than Codex's 8 days. The token broker (codextokens.ts) runs a teammate's
// app-server turns without a copy; only the exec transport still copies.
import { listPeople } from './people.ts';
import type { Provider } from './providers.ts';
import { accountOf, listProviders, loginFileFacts, perPerson, renewCodexLogin } from './providers.ts';
import { recordAuthEvent } from './authevents.ts';

/** Renew an own login once its last renewal is this old (Codex itself renews at 8 days). */
export const FRESH_DAYS = 6;
const DAY = 864e5;
/** How often the round runs, and its first run after the start. */
const EVERY_MS = 3_600_000;
const FIRST_MS = 60_000;
/** Before a shared turn copies a login: renew it first once it is this old (a missed round, a fresh start). */
export const COPY_DAYS = 7;
/** At most this long per login check and renewal: a hung child never stops the job. */
const DEADLINE_MS = 60_000;
/** After a failed renewal, that login waits this long before the next try (no hourly noise in the log). */
const BACKOFF_MS = 6 * 3_600_000;

type Facts = Record<string, string | number | boolean | null>;
export type FreshTarget = { id: string; kind: string; person: string | null };
export type FreshDeps = {
  targets: () => FreshTarget[];
  facts: (t: FreshTarget) => Promise<Facts>;
  renew: (t: FreshTarget) => Promise<boolean>;
  now: () => number;
  /** The person whose Linux user is this (shared servers). */
  personOf?: (linuxUser: string) => string | undefined;
};

/** Whether a login with these facts needs a renewal now: an own ChatGPT login (a refresh token, no API key) whose last
 *  renewal is FRESH_DAYS old or older. Pure, tested. */
export function needsRenewal(f: Facts, now: number, days = FRESH_DAYS): boolean {
  if (f.exists !== true || f.hasRefreshToken !== true || f.authMode === 'apikey') return false;
  const last = typeof f.lastRefresh === 'number' && Number.isFinite(f.lastRefresh) ? f.lastRefresh : null;
  return last === null || last > now || now - last >= days * DAY;
}

/** The renewal of one login, at most one at a time (the hourly round and a shared turn's check share it). `days` is the
 *  caller's age gate so a stricter caller (broker `renewNow`, days=0) does not short-circuit on an age-gated check. */
const inFlight = new Map<string, { job: Promise<boolean>; days: number }>();
/** When a login's last renewal failed: it waits BACKOFF_MS (the shared-turn check does not wait). */
const failedAt = new Map<string, number>();
const keyOf = (t: FreshTarget) => `${t.person ?? ''}/${t.id}`;

function withDeadline<T>(p: Promise<T>, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), DEADLINE_MS)))]).finally(() => clearTimeout(timer));
}

/** Renews `t` when its facts say so (older than `days`), logs the result. True when it was renewed. */
function renewIfOld(t: FreshTarget, deps: FreshDeps, days: number, by = 'codexfresh'): Promise<boolean> {
  const key = keyOf(t);
  const busy = inFlight.get(key);
  if (busy) {
    if (days >= busy.days) return busy.job;
    // A stricter caller (e.g. broker `renewNow` with days=0) waits for the age-gated check; if that returned false
    // without renewing because the login was younger than its gate, retry with our own gate.
    return busy.job.then((ok) => (ok ? true : renewIfOld(t, deps, days, by)));
  }
  const job = (async () => {
    const before = await withDeadline(deps.facts(t), {} as Facts);
    if (!needsRenewal(before, deps.now(), days)) return false;
    const ageDays = typeof before.lastRefresh === 'number' ? Math.round(((deps.now() - before.lastRefresh) / DAY) * 10) / 10 : null;
    const ok = await withDeadline(deps.renew(t), false);
    const after = ok ? await withDeadline(deps.facts(t), {} as Facts) : {};
    const moved = typeof after.lastRefresh === 'number' && after.lastRefresh !== before.lastRefresh;
    const event = { provider: 'codex', account: t.id, person: t.person, detail: { ageDays, by } } as const;
    if (ok && moved) {
      failedAt.delete(key);
      recordAuthEvent({ ...event, kind: 'renewed' });
      return true;
    }
    failedAt.set(key, deps.now());
    recordAuthEvent({ ...event, kind: 'renew_failed', reason: ok ? 'Codex answered, but the login file did not change' : 'Codex did not renew the login' });
    return false;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, { job, days });
  return job;
}

/** One round: every own Codex login that needs it is renewed, one after the other; each renewal is logged. Returns
 *  the ids renewed (`<person>/<provider>`). Never throws. */
export async function freshRound(deps: FreshDeps): Promise<string[]> {
  const done: string[] = [];
  for (const t of deps.targets()) {
    const failed = failedAt.get(keyOf(t));
    if (failed !== undefined && deps.now() - failed < BACKOFF_MS) continue;
    try {
      if (await renewIfOld(t, deps, FRESH_DAYS)) done.push(keyOf(t));
    } catch (e) {
      console.warn(`[codexfresh] ${keyOf(t)}: ${(e as Error).message}`);
    }
  }
  return done;
}

/** Before a teammate's turn or Codex call copies `p`'s login from `sourceLinuxUser` (deploy/taskdesk-as --shared-from):
 *  renews the owner's login first once it is COPY_DAYS old, so the copy cannot be the one that renews it. Never throws;
 *  waits at most for one renewal. */
export async function freshBeforeCopy(p: Pick<Provider, 'id' | 'kind'>, sourceLinuxUser: string, deps: FreshDeps = liveDeps): Promise<void> {
  if (p.kind !== 'codex') return;
  const person = (deps.personOf ?? personOf)(sourceLinuxUser);
  if (!person) return;
  try {
    await renewIfOld({ id: p.id, kind: p.kind, person }, deps, COPY_DAYS);
  } catch (e) {
    console.warn(`[codexfresh] before copy ${person}/${p.id}: ${(e as Error).message}`);
  }
}

/** Renews `person`'s own login of `p` now, whatever its age (the token broker, codextokens.ts: Codex asked for a new
 *  token). Shares the single renewal per login with the round. True when it was renewed. Never throws. */
export async function renewNow(p: Pick<Provider, 'id' | 'kind'>, person: string, deps: FreshDeps = liveDeps): Promise<boolean> {
  try {
    return await renewIfOld({ id: p.id, kind: p.kind, person }, deps, 0, 'broker');
  } catch (e) {
    console.warn(`[codexfresh] renew now ${person}/${p.id}: ${(e as Error).message}`);
    return false;
  }
}

/** Test hook: forget in-flight renewals and back-offs. */
export function resetCodexFresh() {
  inFlight.clear();
  failedAt.clear();
}

/** The person whose Linux user this is (a shared sign-in names its source by Linux user). */
export const personOf = (linuxUser: string) => listPeople().find((x) => x.linuxUser === linuxUser)?.id;

/** Every person's every Codex provider (single user: the one person, null). */
function targets(): FreshTarget[] {
  const codex = listProviders().filter((p) => p.kind === 'codex');
  const people: (string | null)[] = perPerson() ? listPeople().map((p) => p.id) : [null];
  return people.flatMap((person) => codex.map((p) => ({ id: p.id, kind: p.kind, person })));
}

const liveDeps: FreshDeps = {
  targets,
  facts: (t) => loginFileFacts(t, t.person),
  renew: (t) => renewCodexLogin(t.person, accountOf(t)),
  now: Date.now,
};

let running = false;
async function round() {
  if (running) return void console.warn('[codexfresh] the last round still runs: skipped');
  running = true;
  try {
    const done = await freshRound(liveDeps);
    if (done.length) console.log(`[codexfresh] renewed ${done.length} Codex login(s)`);
  } finally {
    running = false;
  }
}

/** Starts the hourly round (index.ts; shared servers only: elsewhere no copy of a login exists, and other Codex apps
 *  on a computer use the same login). */
export function startCodexFresh() {
  setTimeout(() => void round(), FIRST_MS).unref();
  setInterval(() => void round(), EVERY_MS).unref();
}

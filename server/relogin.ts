// Automatic re-login of a server Claude account (multiplayer). When Claude rejects an account's login ("Not logged in",
// an expired or revoked token), the tasks already go on with the person's next account (accounts.ts); this signs the
// account in again without the person: one "Claude account re-login" task per person (whose task hit it, else the account's
// owner, else the first admin) gets a run that does the "Sign in again" flow itself: POST /api/accounts/add, the claude.ai sign-in in
// the server browser, the sign-in mail from the person's work mailbox (Gmail connectors), the code back to Taskdesk.
// The person hears of it only when it fails or needs a 2FA code from their own device. At most one run per account per
// RETRY_MS (relogin.json), so a sign-in that keeps failing does not loop. TASKDESK_RELOGIN=off turns it off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, addEvent, createTask, getTask, updateTask } from './store.ts';
import { getPerson, isMultiplayer, listPeople } from './people.ts';
import { personHome } from './authz.ts';
import { isServer } from './mode.ts';
import { listProviders } from './providers.ts';
import { looksReady } from './modelready.ts';
import { codexReloginIntro, codexReloginRunPrompt, reloginIntro, reloginRunPrompt } from './prompts.ts';

const FILE = path.join(DATA_DIR, 'relogin.json');
/** Who runs the Codex re-login task: Claude when the person has it, else another ready provider (a person on ChatGPT
 *  plus Gemini, OpenRouter or a local model), never the Codex that is signed out. Claude stays when none is ready. */
function reloginRunner(codexId: string, person: string | null | undefined): { provider: string; model: string } {
  const who = person ?? null;
  const providers = listProviders();
  const claude = providers.find((p) => p.kind === 'claude');
  if (claude && looksReady(claude, who)) return { provider: claude.id, model: 'sonnet' };
  const other = providers.find((p) => p.id !== codexId && p.kind !== 'codex' && looksReady(p, who));
  return other ? { provider: other.id, model: '' } : { provider: 'claude', model: 'sonnet' };
}

export const RETRY_MS = 6 * 3600_000;
const COMPANY = 'company';

type State = { tasks: Record<string, string>; last: Record<string, number> };
function load(): State {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { tasks: s.tasks ?? {}, last: s.last ?? {} };
  } catch {
    return { tasks: {}, last: {} };
  }
}
const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify(s, null, 2));

/** Who signs an account in again (their Mac and mailboxes do it): the person who asked or whose task hit the rejected
 * login, else the account's owner when that is a person, else the first admin. (It was the owner or the first admin
 * only: a company account then went to an admin whose Mac and mail had nothing to do with it.) */
export function reloginPerson(owner: string, person: string | null = null): string | null {
  if (person && getPerson(person)) return person;
  if (owner !== COMPANY && getPerson(owner)) return owner;
  return listPeople().find((p) => p.admin)?.id ?? null;
}

/** The person's re-login task: the one made before (not deleted), else a new one, parked in Needs input → done. */
function taskFor(state: State, person: string): string {
  const known = state.tasks[person];
  if (known && getTask(known)) return known;
  const p = getPerson(person)!;
  const task = createTask({
    prompt: reloginIntro(p.name),
    cwd: personHome(p),
    model: 'sonnet',
    provider: 'claude',
    title: 'Claude account re-login',
    owner: person,
    createdBy: { kind: 'person', person },
  });
  updateTask(task.id, { status: 'input', pending: 'done' });
  addEvent(task.id, { kind: 'done', summary: task.prompt, links: [] });
  state.tasks[person] = task.id;
  return task.id;
}

type Deliver = (taskId: string, text: string) => Promise<unknown> | unknown;

/**
 * Start the re-login of one account (Claude rejected its login, or someone asked for it). Returns the task that does
 * it, or null when it is off, not a shared server, nobody may do it, or a run for this account started less than
 * RETRY_MS ago (unless `force`).
 */
export function requestRelogin(account: { id: string; email: string; owner: string }, deliver: Deliver, opts: { force?: boolean; now?: number; person?: string | null } = {}): string | null {
  if (process.env.TASKDESK_RELOGIN === 'off' || !isServer() || !isMultiplayer()) return null;
  const now = opts.now ?? Date.now();
  const state = load();
  if (!opts.force && now - (state.last[account.id] ?? 0) < RETRY_MS) return null;
  const person = reloginPerson(account.owner, opts.person ?? null);
  if (!person) return null;
  const taskId = taskFor(state, person);
  state.last[account.id] = now;
  save(state);
  console.warn(`taskdesk: signing account ${account.id} in again by itself (task ${taskId})`);
  void Promise.resolve(deliver(taskId, reloginRunPrompt(account.email))).catch((e) => console.error('taskdesk: re-login run:', e));
  return taskId;
}

/**
 * Codex (ChatGPT sign-in) the same way: when a turn finds a person's Codex signed out (codexSignedOut in runner.ts; the
 * task has already moved on like at a limit), that person's "Codex re-login" task gets a run: `codex login --device-auth`
 * in the agent's own shell (it runs as the person, so the sign-in lands in their own Codex folder), the device page in the
 * server browser, the email code from their mailboxes. Only on a server (the server browser), only for the person's own
 * ChatGPT sign-in: never for an API key (a refused key is not a sign-in) or a sign-in shared from someone else. At most
 * one run per person and provider per RETRY_MS. `person`: the task's owner (null on a single-user server).
 */
export function requestCodexRelogin(provider: { id: string; name: string; account?: string }, person: string | null, deliver: Deliver, opts: { force?: boolean; now?: number } = {}): string | null {
  if (process.env.TASKDESK_RELOGIN === 'off' || !isServer()) return null;
  if (isMultiplayer() ? !person || !getPerson(person) : false) return null;
  const now = opts.now ?? Date.now();
  const state = load();
  const key = `codex:${provider.id}:${person ?? ''}`;
  if (!opts.force && now - (state.last[key] ?? 0) < RETRY_MS) return null;
  const known = state.tasks[`codex:${person ?? ''}`];
  let taskId = known && getTask(known) ? known : null;
  if (!taskId) {
    const p = person ? getPerson(person) : null;
    const name = p?.name ?? 'you';
    const task = createTask({
      prompt: codexReloginIntro(name),
      cwd: p ? personHome(p) : os.homedir(),
      ...reloginRunner(provider.id, person),
      title: 'Codex re-login',
      ...(person ? { owner: person, createdBy: { kind: 'person' as const, person } } : {}),
    });
    updateTask(task.id, { status: 'input', pending: 'done' });
    addEvent(task.id, { kind: 'done', summary: task.prompt, links: [] });
    taskId = task.id;
    state.tasks[`codex:${person ?? ''}`] = taskId;
  }
  state.last[key] = now;
  save(state);
  console.warn(`taskdesk: signing ${provider.id} in again by itself (task ${taskId})`);
  const id = taskId;
  void Promise.resolve(deliver(id, codexReloginRunPrompt(provider))).catch((e) => console.error('taskdesk: codex re-login run:', e));
  return id;
}

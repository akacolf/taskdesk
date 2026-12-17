// Drive my screen (#4552): the person lets ONE chat's agent drive their computer's real screen (pointer, keys, window
// order) while they watch. The rules are in kit/lib/screenhold.mjs (shared with the kit hook for sessions on the Mac
// itself); this module keeps the holds and decides for Taskdesk's cua_mac / cua_pc proxy (mcpproxy.ts).
//
// - A hold is on the task (`Task.screen`), so every app sees it with the task. One per person: a new one ends the old.
// - Started, resumed and stopped only by the person (routes/tasks.ts `screen`); an agent never.
// - Foreground calls pass only while the desktop app on the computer reports in (`watch`, about once a second): it
//   shows the sign on the screen and watches for the person's own input; input outside the agent's calls pauses the
//   hold at once (`personInput`). No desktop app reporting: nothing passes.
// - Ends by itself: the turn ends after it ran, the chat waits on the person (a card), the time cap, a while without
//   a foreground step, archive, a restart (holds live in memory with the service; `clearHoldsAtStart`).
import fs from 'node:fs';
import path from 'node:path';
import { HOLD_IDLE_MS, HOLD_MAX_MS, HOOK_CALL_MS, WATCH_MS, agentPoint, holdBlocked, holdFile, holdNote, holdRefusal, personInput, sensitiveTarget } from '../kit/lib/screenhold.mjs';
import { broadcast, getTask, listTasks, onChange, updateTask, type Task } from './store.ts';
import { activity } from './activity.ts';
import { userName } from './settings.ts';

export type ScreenHold = NonNullable<Task['screen']>;

/** What only this service knows of a hold (never on the task: it changes every second). */
/** `askedAtStart`: a card was open when the person turned it on; only a card after that ends the hold. */
type Live = { busy: number; lastEnd: number; lastCallAt: number; watchAt: number; sawBusy: boolean; askedAtStart: boolean; noted: boolean };
const live = new Map<string, Live>();
const liveOf = (task: string): Live => {
  let l = live.get(task);
  if (!l) live.set(task, (l = { busy: 0, lastEnd: 0, lastCallAt: 0, watchAt: 0, sawBusy: false, askedAtStart: false, noted: false }));
  return l;
};

const who = (t: Pick<Task, 'owner'>) => t.owner ?? null;
const held = (person: string | null) => listTasks().filter((t) => t.screen && who(t) === person);

/** The data dir's calls file of the kit hook: when its last foreground call started (sessions on the Mac itself). */
function hookCallAt(task: string, file = holdFile()): number {
  try {
    const n = Number(fs.readFileSync(path.join(path.dirname(file), 'screen-hold-calls', task), 'utf8'));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** The hold as the shared rule reads it (task field + what this service knows). */
function ruleView(t: Task): { since: number; until: number; paused: boolean; lastCallAt: number; watchAt: number } | null {
  if (!t.screen) return null;
  const l = liveOf(t.id);
  return { since: t.screen.since, until: t.screen.until, paused: !!t.screen.paused, lastCallAt: Math.max(l.lastCallAt, hookCallAt(t.id)), watchAt: l.watchAt };
}

/** The file for the kit hook (sessions on the Mac itself): the live holds, by task. Written on every change. */
function writeFile() {
  const holds: Record<string, unknown> = {};
  for (const t of listTasks()) {
    const v = ruleView(t);
    if (v) holds[t.id] = v;
  }
  const file = holdFile();
  try {
    if (!Object.keys(holds).length) {
      fs.rmSync(file, { force: true });
      return;
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ holds }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    console.error(`[screen] ${(e as Error).message}`);
  }
}

const clock = (at: number) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Start a hold for this task (the person's click): ends any other of the same person's. */
export function startHold(task: Task, now = Date.now()): ScreenHold {
  for (const t of held(who(task))) if (t.id !== task.id) endHold(t.id, 'moved');
  const screen: ScreenHold = { since: now, until: now + HOLD_MAX_MS, paused: null, watched: false };
  live.set(task.id, { busy: 0, lastEnd: 0, lastCallAt: 0, watchAt: 0, sawBusy: task.busy, askedAtStart: !!task.asking, noted: false });
  updateTask(task.id, { screen });
  activity(task.id, 'screen', `Drive my screen on until ${clock(screen.until)}: the agent may use the pointer and keys while you watch`);
  writeFile();
  return screen;
}

const ENDED: Record<string, string> = {
  person: 'Drive my screen off',
  turn: 'Drive my screen ended with the turn',
  waits: 'Drive my screen ended: the chat waits for you',
  time: 'Drive my screen ended: its time ran out',
  idle: 'Drive my screen ended: no step on the screen for a while',
  moved: 'Drive my screen moved to another chat',
  archived: 'Drive my screen ended: the chat was archived',
};

/** End this task's hold, with why (a key of ENDED). */
export function endHold(taskId: string, why: keyof typeof ENDED | string = 'person') {
  const t = getTask(taskId);
  live.delete(taskId);
  if (!t?.screen) return;
  updateTask(taskId, { screen: null });
  activity(taskId, 'screen', ENDED[why] ?? ENDED.person);
  writeFile();
}

/** The person took over (their own input) or resumes. */
function setPaused(t: Task, paused: boolean, now = Date.now()) {
  if (!t.screen || !!t.screen.paused === paused) return;
  updateTask(t.id, { screen: { ...t.screen, paused: paused ? now : null } });
  if (paused) activity(t.id, 'screen', 'Drive my screen paused: you took over');
  else {
    // A fresh start of the idle clock: the agent gets its time again.
    liveOf(t.id).lastCallAt = now;
    activity(t.id, 'screen', 'Drive my screen resumed');
  }
  writeFile();
}

export const resumeHold = (t: Task) => setPaused(t, false);

/**
 * The desktop app on the person's computer reports in (about once a second while it shows the sign): the hold stays
 * watched, and `inputAgoMs` (the person's mouse or keys this long ago, null: none) pauses it when it was their own.
 * `away`: the pointer left the spot the agent's own call put it on (the agent pointer, electron/screensign.cjs).
 */
export function watchReport(person: string | null, inputAgoMs: number | null, now = Date.now(), away = false) {
  for (const t of held(person)) {
    const l = liveOf(t.id);
    l.watchAt = now;
    if (!t.screen!.watched) updateTask(t.id, { screen: { ...t.screen!, watched: true } });
    if (inputAgoMs !== null && Number.isFinite(inputAgoMs) && !t.screen!.paused) {
      const hook = hookCallAt(t.id);
      const lastEnd = Math.max(l.lastEnd, hook ? hook + HOOK_CALL_MS : 0);
      if (personInput({ at: now - Math.max(0, inputAgoMs), busy: l.busy, lastEnd, since: t.screen!.since, away })) setPaused(getTask(t.id)!, true, now);
    }
  }
  writeFile();
}

/** What the proxy does with a foreground Cua call of this task: pass it, or refuse with the text. null: no hold here. */
export function holdDecision(person: string | null, taskId: string, tool: string, args: unknown, now = Date.now()): { ok: true } | { ok: false; text: string } | null {
  const t = getTask(taskId);
  if (!t?.screen || who(t) !== person) return null;
  const name = userName(person);
  if (sensitiveTarget(tool, args)) return { ok: false, text: holdRefusal('sensitive', name) };
  const blocked = holdBlocked(ruleView(t), now);
  return blocked ? { ok: false, text: holdRefusal(blocked, name) } : { ok: true };
}

/**
 * A Cua call of this task starts / ends (all of them while it holds the screen: their input is not the person's).
 * A desktop-scoped pointer call also tells the person's desktop app where it lands (`screen-pointer`, live only, never
 * on the task): it draws the agent pointer there and tells the agent's own pointer moves from the person's.
 */
export function callStart(taskId: string, now = Date.now(), tool?: string, args?: unknown) {
  const t = getTask(taskId);
  if (!t?.screen) return;
  const l = liveOf(taskId);
  l.busy++;
  l.lastCallAt = now;
  const point = tool && !t.screen.paused ? agentPoint(tool, args) : null;
  if (point) broadcast({ type: 'screen-pointer', taskId, ...(t.owner ? { person: t.owner } : {}), ...point });
}
export function callEnd(taskId: string, now = Date.now()) {
  const l = live.get(taskId);
  if (!l) return;
  l.busy = Math.max(0, l.busy - 1);
  l.lastEnd = now;
}

/** The note the agent reads once, with the first result of a Cua call while the hold lets it drive. */
export function takeHoldNote(taskId: string): string | null {
  const t = getTask(taskId);
  if (!t?.screen || t.screen.paused) return null;
  const l = liveOf(taskId);
  if (l.noted) return null;
  l.noted = true;
  return holdNote(userName(who(t)), clock(t.screen.until));
}

/** Why this hold ends now on its own (`turn`, `waits`, `time`, `idle`, `archived`), or null. */
export function endsBy(t: Task, now = Date.now()): string | null {
  if (!t.screen) return null;
  const l = liveOf(t.id);
  if (t.status === 'archived') return 'archived';
  if (!t.asking) l.askedAtStart = false;
  else if (!l.askedAtStart) return 'waits';
  if (t.busy) l.sawBusy = true;
  else if (l.sawBusy) return 'turn';
  if (now >= t.screen.until) return 'time';
  if (!t.screen.paused && now - Math.max(t.screen.since, l.lastCallAt, hookCallAt(t.id)) > HOLD_IDLE_MS) return 'idle';
  return null;
}

let timer: NodeJS.Timeout | null = null;
/** At start: holds of the last run end (nobody watches, the sign is gone); then the rules above keep them. */
export function startScreenHolds() {
  for (const t of listTasks()) if (t.screen) updateTask(t.id, { screen: null });
  writeFile();
  onChange((msg) => {
    const m = msg as { type?: string; task?: Task };
    if (m.type !== 'task' || !m.task?.screen) return;
    const why = endsBy(m.task);
    if (why) queueMicrotask(() => endHold(m.task!.id, why));
  });
  timer ??= setInterval(() => {
    const now = Date.now();
    for (const t of listTasks()) {
      if (!t.screen) continue;
      const why = endsBy(t, now);
      if (why) endHold(t.id, why);
      else if (t.screen.watched && now - liveOf(t.id).watchAt > WATCH_MS) updateTask(t.id, { screen: { ...t.screen, watched: false } });
    }
  }, 2_000);
  timer.unref?.();
}

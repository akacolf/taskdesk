// One scheduled job added to a task: the `schedule` tool of an agent (tools.ts) and the New task screen's Repeat
// (POST /api/tasks with `repeat`, routes/tasks.ts) both go through `addJob`, so both keep the same rules.
import { randomUUID } from 'node:crypto';
import { isOneDateCron } from '../web/repeat.ts';
import { type By, activity } from './activity.ts';
import { nameJobs } from './runner.ts';
import { nextCron, personZone, timeLabel, zoneOrNull } from './cronzone.ts';
import { GATE_MIN_GAP, minGap } from './schedgate.ts';
import { getTask, updateTask } from './store.ts';
import { metrics } from './goaltypes.ts';

// Names and shortcuts of crontab(5), so a cron written as a person or an agent knows it ("0 9 * * MON-FRI", "@daily")
// is saved as the numbers every app reads (cronText in web/cron.ts and its phone ports, nextCron in cronzone.ts).
const SHORTCUTS: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** A field's three-letter names as numbers ("MON-FRI" → "1-5", "jan,jul" → "1,7"); `first`: the number of the first
 *  name. A word that is no name stays as it is, so the cron stays invalid. */
const numbered = (field: string, names: string[], first: number) =>
  field.replace(/[a-z]+/gi, (w) => {
    const i = names.indexOf(w.toLowerCase());
    return i < 0 ? w : String(i + first);
  });

/** One way to write each job: single spaces between the fields ("0  9 * * *" and "0 9 * * *" are the same job), a
 *  shortcut as its five fields ("@daily" is "0 0 * * *") and month and weekday names as numbers ("0 9 * * MON-FRI" is
 *  "0 9 * * 1-5"). */
export const normalizeCron = (raw: string) => {
  const cron = raw.trim().replace(/\s+/g, ' ');
  const short = SHORTCUTS[cron.toLowerCase()];
  if (short) return short;
  const f = cron.split(' ');
  if (f.length !== 5) return cron;
  return [f[0], f[1], f[2], numbered(f[3], MONTHS, 1), numbered(f[4], DAYS, 0)].join(' ');
};

export { isOneDateCron };

export type CronCheck = { ok: true; cron: string; next: number } | { ok: false; why: 'invalid' | 'one-date' | 'often'; gap?: number };

/** The rules every new job's cron meets: valid, recurring, and at most once an hour unless it has a gate. `next` is
 *  its next run on the wall clock of `tz` (the server's zone without one). */
export function checkCron(raw: string, gate?: string, tz?: string | null): CronCheck {
  const cron = normalizeCron(raw);
  const next = nextCron(cron, Date.now(), tz);
  if (next === null) return { ok: false, why: 'invalid' };
  if (isOneDateCron(cron)) return { ok: false, why: 'one-date' };
  const gap = minGap(cron, (c, from) => nextCron(c, from, tz));
  if (!gate && gap !== null && gap < GATE_MIN_GAP) return { ok: false, why: 'often', gap };
  return { ok: true, cron, next };
}

export type JobArgs = {
  cron: string;
  prompt: string;
  gate?: string;
  /** default true: each run is a new short session */
  fresh?: boolean;
  /** fresh runs: the connectors the run gets; null: every connector of the task (a job a person set up) */
  connectors?: string[] | null;
  model?: string;
  title?: string;
  about?: string;
  /** who set it up, for the activity row (activity.ts byOf) */
  by?: By;
  /** the time zone of the app that set it up (`tz` in the request); none: the existing job's own zone, else the person's current one */
  tz?: unknown;
  /** its first run is now (New task's Repeat): Scheduled shows it as its last run */
  ranNow?: boolean;
};

/** Adds (or, for the same cron, replaces) a job of the task using the cron returned by `checkCron`. */
export function addJob(taskId: string, args: JobArgs) {
  const t = getTask(taskId);
  const { cron } = args;
  const current = t?.workflow?.jobs ?? [];
  // A Bot's goal check keeps its own job: a schedule with the same time never takes it over (or resumes it).
  const goalIds = new Set(metrics(t?.bot).map((g) => g.id));
  const old = current.find((j) => !goalIds.has(j.id) && normalizeCron(j.cron) === cron);
  // "Every day 9:00" is 9:00 where the person is (#1170): the app's zone, else the existing job's own zone (the same cron keeps it), else the person's current one.
  const own = zoneOrNull(args.tz) ?? (old ? zoneOrNull(old.tz) : personZone(t?.owner));
  const tz = own ?? personZone(t?.owner);
  const jobs = current.filter((j) => goalIds.has(j.id) || normalizeCron(j.cron) !== cron);
  const next = nextCron(cron, Date.now(), tz)!;
  const gate = args.gate?.trim() || undefined;
  const model = args.model?.trim() || undefined;
  const title = args.title?.trim().slice(0, 48) || (old?.prompt === args.prompt ? old?.title : undefined);
  const about = args.about?.replace(/\s+/g, ' ').trim().slice(0, 200) || old?.about;
  const fresh = args.fresh !== false;
  const connectors = fresh && args.connectors ? args.connectors : null;
  // The same cron again: the same job (its id names its state file), resumed if it was paused.
  jobs.push({ id: old?.id ?? randomUUID().slice(0, 8), ...(old?.stateTaskId ? { stateTaskId: old.stateTaskId } : {}), cron, prompt: args.prompt, ...(title ? { title } : {}), ...(about ? { about } : {}), ...(old?.last ? { last: old.last } : {}), nextRunAt: next, ...(own ? { tz: own } : {}), ...(args.ranNow ? { lastRunAt: Date.now() } : {}), ...(gate ? { gate } : {}), ...(fresh ? { fresh: true } : {}), ...(model ? { model } : {}), ...(connectors ? { connectors } : {}) });
  updateTask(taskId, { workflow: { jobs } });
  if (!title) void nameJobs(taskId).catch(() => {});
  const extras = [gate && 'with a gate', fresh && 'fresh sessions', connectors && (connectors.length ? `connectors: ${connectors.join(', ')}` : 'no connectors'), model].filter(Boolean).join(', ');
  activity(taskId, 'schedule', `${old?.paused ? 'Resumed' : 'Scheduled'} ${cron}${extras ? ` (${extras})` : ''}, next run ${timeLabel(next, tz)}${tz ? ` (${tz})` : ''}`, args.by ? { by: args.by } : undefined);
  return { next, fresh, connectors, task: t, tz };
}

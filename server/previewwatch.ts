// The preview next to the chat always shows the newest version of a file the agent opened there (`ui` open_artifact
// `path`). A file's address (`/preview/<token>/<file>`) stays the same when the agent writes the file again, so the
// clients had no reason to load it again and kept the version they loaded first. Here every file a task shows is
// watched (a stat once a second, which also sees a file replaced by a rename); when it changes, its preview entry gets
// a newer `rev` and comes first again (`bumpLocalBrowserPage` in store.ts). The task's update reaches every
// client: the web reloads an open preview whose rev grew (ArtifactPane), the phone apps offer the page again.
// Not on other places (a copy of the file is shown there: the agent's next open_artifact copies it again).
// `TASKDESK_PREVIEW_WATCH=off` turns it off.
import fs from 'node:fs';
import path from 'node:path';
import { isLocalBrowserPath, resolveLocalBrowser } from './localbrowser.ts';
import { bumpLocalBrowserPage, getTask, listTasks, updateTask } from './store.ts';

const POLL_MS = 1000;
/** A write in several steps (a rewrite, an editor's save) counts once, after it settled. */
const SETTLE_MS = 300;
/** The newest previews of a task that are watched, and all of them on this machine. */
export const PER_TASK = 4;
export const MAX_WATCHED = 200;
/** At startup: previews of tasks touched within this time are watched again. */
const KEEP_MS = 3 * 86_400_000;

type Watch = { task: string; url: string; file: string; mtime: number; pending?: number; since: number; timer?: NodeJS.Timeout };
const watched = new Map<string, Watch>();
const keyOf = (task: string, url: string) => `${task}\0${url}`;
let poll: NodeJS.Timeout | undefined;

function tickWatch(w: Watch) {
  const m = safeMtime(w.file);
  // A replacement file can carry an older timestamp, for example when extracted from an archive.
  if (m === undefined || m === (w.pending ?? w.mtime)) return;
  w.pending = m;
  clearTimeout(w.timer);
  w.timer = setTimeout(() => {
    w.pending = undefined;
    const latest = safeMtime(w.file);
    if (latest !== undefined && latest !== w.mtime) changed(w, latest);
  }, SETTLE_MS);
  w.timer.unref?.();
}

function ensurePoll() {
  if (poll || watched.size === 0) return;
  poll = setInterval(() => {
    for (const w of [...watched.values()]) tickWatch(w);
  }, POLL_MS);
  poll.unref?.();
}

export function previewWatchOn(): boolean {
  return process.env.TASKDESK_PREVIEW_WATCH !== 'off';
}

/** The file a /preview/ address shows now (a folder: its index.html) and its time, after preview.ts's own checks;
 *  null for any other address. */
export function previewFile(url: string): { file: string; mtime: number } | null {
  const pathname = url.split(/[?#]/)[0] ?? '';
  if (!isLocalBrowserPath(pathname)) return null;
  const r = resolveLocalBrowser(pathname);
  try {
    if (r.kind === 'file') return { file: r.file, mtime: Math.round(fs.fstatSync(r.fd).mtimeMs) };
    if (r.kind === 'dir') {
      const index = path.join(r.dir, 'index.html');
      return { file: index, mtime: Math.round(fs.statSync(index).mtimeMs) };
    }
  } catch {
    return null;
  } finally {
    if (r.kind === 'file') fs.closeSync(r.fd);
  }
  return null;
}

function unwatch(key: string) {
  const w = watched.get(key);
  if (!w) return;
  clearTimeout(w.timer);
  watched.delete(key);
  if (watched.size === 0) {
    clearInterval(poll);
    poll = undefined;
  }
}

/** Each settled file change advances the revision, independently of the file's timestamp. */
function changed(w: Watch, mtime: number) {
  const task = getTask(w.task);
  if (!task || task.status === 'archived') return unwatch(keyOf(w.task, w.url));
  w.mtime = mtime;
  const entry = task.localBrowserPages?.find((p) => p.url === w.url);
  // The entry is gone (more than MAX_PREVIEWS pages since): nothing shows it any more.
  if (!entry) return unwatch(keyOf(w.task, w.url));
  const next = bumpLocalBrowserPage(task.localBrowserPages, w.url, Math.max(mtime, (entry.rev ?? 0) + 1));
  if (next && next !== task.localBrowserPages) updateTask(task.id, { localBrowserPages: next });
}

/** Watches the file behind a task's preview address (the agent opened it, or it is one of the newest at startup).
 *  Returns the file's time (the rev the address has now), or undefined when it is not a file of this machine. */
export function watchPreview(taskId: string, url: string, now = Date.now()): number | undefined {
  const f = previewFile(url);
  if (!f) return undefined;
  if (!previewWatchOn()) return f.mtime;
  const key = keyOf(taskId, url);
  const had = watched.get(key);
  if (had && had.file === f.file) {
    clearTimeout(had.timer);
    had.pending = undefined;
    had.mtime = f.mtime;
    had.since = now;
  } else {
    unwatch(key);
    const w: Watch = { task: taskId, url, file: f.file, mtime: f.mtime, since: now };
    watched.set(key, w);
    ensurePoll();
  }
  // Only the newest few of a task, and a cap for the machine: the oldest go first.
  const mine = [...watched.values()].filter((w) => w.task === taskId).sort((a, b) => b.since - a.since);
  for (const old of mine.slice(PER_TASK)) unwatch(keyOf(old.task, old.url));
  if (watched.size > MAX_WATCHED) {
    const all = [...watched.values()].sort((a, b) => a.since - b.since);
    for (const old of all.slice(0, watched.size - MAX_WATCHED)) unwatch(keyOf(old.task, old.url));
  }
  return f.mtime;
}

function safeMtime(file: string): number | undefined {
  try {
    return Math.round(fs.statSync(file).mtimeMs);
  } catch {
    return undefined;
  }
}

/** What is watched now (tests, the doctor). */
export function watchedPreviews(): { task: string; url: string; file: string }[] {
  return [...watched.values()].map(({ task, url, file }) => ({ task, url, file }));
}

export function stopPreviewWatch() {
  for (const key of [...watched.keys()]) unwatch(key);
  clearInterval(sweep);
  sweep = undefined;
}

let sweep: NodeJS.Timeout | undefined;

/** At startup: watch the newest file previews of the tasks touched lately again; every 10 min drop the watches of
 *  archived and deleted tasks. */
export function startPreviewWatch(now = Date.now()) {
  if (!previewWatchOn()) return;
  for (const t of listTasks()) {
    if (t.status === 'archived' || now - (t.updatedAt ?? 0) > KEEP_MS) continue;
    for (const p of (t.localBrowserPages ?? []).filter((p) => isLocalBrowserPath(p.url)).slice(0, PER_TASK).reverse()) watchPreview(t.id, p.url, p.at);
  }
  clearInterval(sweep);
  sweep = setInterval(() => {
    for (const w of [...watched.values()]) {
      const t = getTask(w.task);
      if (!t || t.status === 'archived') unwatch(keyOf(w.task, w.url));
    }
  }, 600_000);
  sweep.unref?.();
}

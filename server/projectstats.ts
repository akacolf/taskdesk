// Project-level health statistics and bulk archive-done selection (server/routes/tasks.ts, web/ProjectPage.tsx).
// Pure functions over a project's main chats (already owner-scoped by projectChats in server/projectcontext.ts).
import type { Task } from './store.ts';

export type ProjectStatTask = Pick<Task, 'id' | 'title' | 'status' | 'busy' | 'pending' | 'asking' | 'costUsd' | 'updatedAt' | 'bot'>;

export type ProjectStats = {
  total: number;
  active: number;
  working: number;
  needsYou: number;
  done: number;
  archived: number;
  costUsd: number;
  lastActivityAt: number | null;
};

/** Whether an active chat currently needs the person's attention (mirrors web/view.ts needsYou). */
export function taskNeedsYou(t: Pick<ProjectStatTask, 'status' | 'busy' | 'pending' | 'asking'>): boolean {
  if (t.status === 'archived') return false;
  if (t.asking) return true;
  if (t.busy) return false;
  return t.status === 'input' || t.pending !== null;
}

/** Whether an active chat is cleanly finished and safe to archive in bulk (never Bots, working, or asking chats). */
export function isArchivableDoneTask(t: Pick<ProjectStatTask, 'status' | 'busy' | 'pending' | 'asking' | 'bot'>): boolean {
  return t.status !== 'archived' && !t.busy && !t.asking && t.pending === 'done' && !t.bot;
}

/** Aggregate live health and spend stats across all chats in a project. */
export function computeProjectStats(chats: ProjectStatTask[]): ProjectStats {
  let active = 0;
  let working = 0;
  let needsYou = 0;
  let done = 0;
  let archived = 0;
  let cost = 0;
  let lastActivityAt: number | null = null;

  for (const t of chats) {
    if (typeof t.costUsd === 'number' && Number.isFinite(t.costUsd)) cost += t.costUsd;
    if (typeof t.updatedAt === 'number' && (lastActivityAt === null || t.updatedAt > lastActivityAt)) {
      lastActivityAt = t.updatedAt;
    }
    if (t.status === 'archived') {
      archived++;
      continue;
    }
    active++;
    if (t.busy) working++;
    if (taskNeedsYou(t)) needsYou++;
    if (isArchivableDoneTask(t)) done++;
  }

  return {
    total: chats.length,
    active,
    working,
    needsYou,
    done,
    archived,
    costUsd: Math.round(cost * 10_000) / 10_000,
    lastActivityAt,
  };
}

/** Chats in a project eligible for one-click "Archive done" cleanup. */
export function archivableDoneChats<T extends ProjectStatTask>(chats: T[]): T[] {
  return chats.filter(isArchivableDoneTask);
}

// Bookmarked messages of a task (Task.bookmarks): mark key turns in a long chat (a decision, an answer, a link,
// a done card) so you can jump back to them from the Details panel or with ⌥[ / ⌥]. Pure functions shared by the
// server (routes/tasks.ts) and the web (Bookmarks.tsx, Chat.tsx), tested in web/bookmarks.test.ts.
import { splitCite } from './cite.ts';
import { splitAttachments } from './imagerefs.ts';
import { splitPicks } from './picker.ts';
import { splitQuote } from './quote.ts';

export type BookmarkRole = 'user' | 'assistant' | 'card';

export type Bookmark = {
  /** The id of the bookmarked ChatEvent. */
  evId: string;
  /** Short one-line plain preview of the message. */
  excerpt: string;
  /** Who wrote the message: the person, the agent, or a card. */
  role: BookmarkRole;
  /** Optional short label the person added ("Final API schema", "Deploy steps"). */
  note?: string;
  /** When the bookmark was added (ms). */
  at: number;
  /** Multiplayer: who bookmarked it (display name or id). */
  by?: string;
};

export const MAX_BOOKMARKS = 100;
export const MAX_EXCERPT = 140;
export const MAX_NOTE = 160;

const EV_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function clamp(s: string, max: number): string {
  const clean = oneLine(s);
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return `${chars.slice(0, Math.max(1, max - 1)).join('').trimEnd()}…`;
}

/** Extracts a short plain-text preview for a bookmark from a user, assistant, ask, or done event. */
export function bookmarkExcerpt(ev: { kind: string; text?: string; question?: string; summary?: string; voice?: unknown }): string {
  if (ev.kind === 'user') {
    const raw = ev.text ?? '';
    const { body: withPicks, files } = splitAttachments(raw);
    const { body: whole, picks } = splitPicks(withPicks);
    const { body } = splitQuote(whole);
    const clean = oneLine(body);
    if (clean) return clamp(clean, MAX_EXCERPT);
    if (picks.length) return clamp(picks.map((p) => p.what).join(', '), MAX_EXCERPT);
    if (files.length) return clamp(files.join(', '), MAX_EXCERPT);
    if (ev.voice) return 'Voice message';
    return 'Message';
  }
  if (ev.kind === 'assistant') {
    const { body } = splitCite(ev.text ?? '');
    const stripped = body
      .replace(/```[\s\S]*?```/g, ' [code] ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^[#>*\-\s]+/gm, '');
    return clamp(stripped, MAX_EXCERPT) || 'Agent message';
  }
  if (ev.kind === 'ask') return clamp(ev.question ?? '', MAX_EXCERPT) || 'Question card';
  if (ev.kind === 'done') return clamp(ev.summary ?? '', MAX_EXCERPT) || 'Done summary';
  return clamp(ev.text ?? '', MAX_EXCERPT) || 'Message';
}

export function bookmarkRole(kind: string): BookmarkRole {
  if (kind === 'user') return 'user';
  if (kind === 'assistant') return 'assistant';
  return 'card';
}

const roleOf = (v: unknown): BookmarkRole => (v === 'user' || v === 'assistant' || v === 'card' ? v : 'assistant');

/**
 * Applies one bookmark mutation to a task's bookmark list:
 * - `{ evId, remove: true }`: removes the bookmark (idempotent).
 * - `{ evId, excerpt?, role?, note? }`: adds a bookmark, or updates `note` / `excerpt` on an existing one
 *   (`note: ""` clears the note).
 */
export function applyBookmark(
  list: readonly Bookmark[],
  body: Record<string, unknown>,
  now = Date.now(),
  by?: string,
): { list: Bookmark[]; bookmark: Bookmark | null; removed?: boolean } | { error: string } {
  const evId = typeof body.evId === 'string' ? body.evId.trim() : '';
  if (!evId || !EV_ID_RE.test(evId)) return { error: 'A bookmark needs a valid message id (evId).' };

  const idx = list.findIndex((b) => b.evId === evId);
  if (body.remove === true) {
    if (idx < 0) return { list: [...list], bookmark: null, removed: true };
    const removed = list[idx];
    return { list: list.filter((b) => b.evId !== evId), bookmark: removed, removed: true };
  }

  const prev = idx >= 0 ? list[idx] : undefined;
  if (!prev && list.length >= MAX_BOOKMARKS) {
    return { error: `At most ${MAX_BOOKMARKS} bookmarks per task.` };
  }

  const rawExcerpt = typeof body.excerpt === 'string' ? clamp(body.excerpt, MAX_EXCERPT) : undefined;
  const excerpt = rawExcerpt || prev?.excerpt || 'Message';
  const role = body.role !== undefined ? roleOf(body.role) : (prev?.role ?? 'assistant');

  let note = prev?.note;
  if (body.note !== undefined) {
    if (typeof body.note !== 'string') return { error: 'Bookmark note must be text.' };
    const cleaned = clamp(body.note, MAX_NOTE);
    note = cleaned || undefined;
  }

  const next: Bookmark = {
    evId,
    excerpt,
    role,
    at: prev?.at ?? now,
    ...(note ? { note } : {}),
    ...(prev?.by ? { by: prev.by } : by ? { by } : {}),
  };

  const out = [...list];
  if (idx >= 0) out[idx] = next;
  else out.push(next);
  return { list: out, bookmark: next };
}

/** True when `evId` is bookmarked in `list`. */
export function isBookmarked(list: readonly Bookmark[] | undefined, evId: string): boolean {
  return !!list?.some((b) => b.evId === evId);
}

/** Orders bookmarks in conversation order when events are available; unknown events follow by bookmark time. */
export function sortBookmarks(list: readonly Bookmark[], eventOrder?: readonly { id: string }[]): Bookmark[] {
  if (!list.length) return [];
  if (!eventOrder?.length) return [...list].sort((a, b) => a.at - b.at);
  const pos = new Map<string, number>();
  eventOrder.forEach((e, i) => pos.set(e.id, i));
  return [...list].sort((a, b) => {
    const pa = pos.get(a.evId);
    const pb = pos.get(b.evId);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.at - b.at;
  });
}

/** Returns the next (`dir = 1`) or previous (`dir = -1`) bookmarked event id in conversation order, wrapping around. */
export function nextBookmarkId(
  list: readonly Bookmark[],
  currentId: string | null,
  dir: 1 | -1,
  eventOrder?: readonly { id: string }[],
): { evId: string; index: number; total: number } | null {
  const ordered = sortBookmarks(list, eventOrder);
  if (!ordered.length) return null;
  const idx = currentId ? ordered.findIndex((b) => b.evId === currentId) : -1;
  const nextIdx =
    idx < 0
      ? dir > 0
        ? 0
        : ordered.length - 1
      : (idx + dir + ordered.length) % ordered.length;
  return { evId: ordered[nextIdx].evId, index: nextIdx, total: ordered.length };
}

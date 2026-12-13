// Full-text search across task chats (GET /api/tasks/search, ⇧⌘F in web/ChatSearch.tsx).
// Searches human-readable chat events (user messages, agent replies, question cards, done summaries, errors),
// skipping hidden (rewound/cancelled/replaced) events and raw tool noise. Pure; tested in chatsearch.test.ts.
import type { ChatEvent, Task } from './store.ts';

export type ChatSearchKind = 'user' | 'assistant' | 'ask' | 'done' | 'error';

export type ChatSearchHit = {
  taskId: string;
  title: string;
  status: Task['status'];
  cwd: string;
  updatedAt: number;
  archived: boolean;
  eventId: string;
  eventAt: number;
  eventKind: ChatSearchKind;
  snippet: string;
  /** Highlight [start, end) character offsets inside `snippet`. */
  ranges: [number, number][];
  /** Total matching events in this task. */
  matches: number;
};

export type ChatSearchResult = {
  query: string;
  hits: ChatSearchHit[];
  truncated: boolean;
};

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const MAX_TERMS = 10;
const MAX_TASKS_SCANNED = 500;
const SNIPPET_MAX = 180;

/** Lower case with the same length, matching web/find.ts so Turkish İ and ı fold to i without shifting offsets. */
export const fold = (s: string) => s.replace(/[İı]/g, 'i').toLowerCase();

/** Parse a search query into folded terms, preserving double-quoted phrases. */
export function parseSearchTerms(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /"([^"]+)"|(\S+)/g;
  for (const m of raw.matchAll(re)) {
    const term = fold((m[1] ?? m[2] ?? '').trim());
    if (!term || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

/** Extract human-readable text from a single chat event; null for hidden events or non-chat noise. */
export function eventSearchText(ev: ChatEvent): { kind: ChatSearchKind; text: string } | null {
  if (ev.hidden) return null;
  switch (ev.kind) {
    case 'user':
      return ev.text.trim() ? { kind: 'user', text: ev.text } : null;
    case 'assistant':
      return ev.text.trim() ? { kind: 'assistant', text: ev.text } : null;
    case 'ask': {
      const parts = [ev.question, ev.context, ...ev.options.map((o) => o.label)].map((s) => s?.trim()).filter(Boolean);
      return parts.length ? { kind: 'ask', text: parts.join(' — ') } : null;
    }
    case 'done':
      return ev.summary.trim() ? { kind: 'done', text: ev.summary } : null;
    case 'error':
      return ev.text.trim() ? { kind: 'error', text: ev.text } : null;
    default:
      return null;
  }
}

/** Merge overlapping or adjacent [start, end) ranges. */
function mergeRanges(ranges: [number, number][]): [number, number][] {
  if (ranges.length <= 1) return ranges;
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = out[out.length - 1];
    const cur = ranges[i];
    if (cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
    else out.push(cur);
  }
  return out;
}

/** Build a compact snippet centered around the first match, with highlight ranges inside the returned snippet. */
export function makeSnippet(text: string, terms: readonly string[], maxLen = SNIPPET_MAX): { snippet: string; ranges: [number, number][] } {
  const flat = text.replace(/\s+/g, ' ').trim();
  const folded = fold(flat);
  let first = -1;
  for (const t of terms) {
    const i = folded.indexOf(t);
    if (i >= 0 && (first < 0 || i < first)) first = i;
  }
  let start = 0;
  let end = flat.length;
  if (flat.length > maxLen) {
    const lead = Math.floor(maxLen / 3);
    start = first > lead ? Math.min(first - lead, flat.length - maxLen) : 0;
    // Snap start forward to a word boundary when close so snippets read cleanly.
    if (start > 0) {
      const sp = flat.indexOf(' ', start);
      if (sp > start && sp - start <= 16 && (first < 0 || sp < first)) start = sp + 1;
    }
    end = Math.min(flat.length, start + maxLen);
    if (end < flat.length) {
      const sp = flat.lastIndexOf(' ', end);
      if (sp > start + Math.floor(maxLen / 2)) end = sp;
    }
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  const slice = flat.slice(start, end);
  const snippet = `${prefix}${slice}${suffix}`;
  const sliceFolded = fold(slice);
  const rawRanges: [number, number][] = [];
  for (const t of terms) {
    for (let i = sliceFolded.indexOf(t); i >= 0; i = sliceFolded.indexOf(t, i + t.length)) {
      rawRanges.push([prefix.length + i, prefix.length + i + t.length]);
    }
  }
  return { snippet, ranges: mergeRanges(rawRanges) };
}

/**
 * Search across a person's authorized tasks (newest activity first).
 * Each task appears at most once with its most recent matching message and total matching message count.
 */
export function searchTaskChats(
  tasks: readonly Task[],
  getEvents: (taskId: string) => readonly ChatEvent[],
  opts: { q: string; archived?: boolean; limit?: number },
): ChatSearchResult {
  const query = opts.q.trim();
  const terms = parseSearchTerms(query);
  if (!terms.length) return { query, hits: [], truncated: false };

  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(opts.limit ?? DEFAULT_LIMIT)));
  const candidates = tasks
    .filter((t) => (opts.archived ? true : t.status !== 'archived'))
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const hits: ChatSearchHit[] = [];
  let truncated = false;
  const maxScan = Math.min(candidates.length, MAX_TASKS_SCANNED);

  for (let i = 0; i < maxScan; i++) {
    const task = candidates[i];
    const events = getEvents(task.id);
    let bestEv: ChatEvent | null = null;
    let bestKind: ChatSearchKind = 'assistant';
    let bestText = '';
    let matches = 0;

    // Scan newest to oldest so the latest matching message surfaces first.
    for (let j = events.length - 1; j >= 0; j--) {
      const ev = events[j];
      const extracted = eventSearchText(ev);
      if (!extracted) continue;
      const folded = fold(extracted.text);
      if (!terms.every((t) => folded.includes(t))) continue;
      matches++;
      if (!bestEv) {
        bestEv = ev;
        bestKind = extracted.kind;
        bestText = extracted.text;
      }
    }

    if (!bestEv) continue;
    if (hits.length >= limit) {
      truncated = true;
      break;
    }
    const { snippet, ranges } = makeSnippet(bestText, terms);
    hits.push({
      taskId: task.id,
      title: task.title,
      status: task.status,
      cwd: task.cwd,
      updatedAt: task.updatedAt,
      archived: task.status === 'archived',
      eventId: bestEv.id,
      eventAt: bestEv.at,
      eventKind: bestKind,
      snippet,
      ranges,
      matches,
    });
  }

  if (candidates.length > MAX_TASKS_SCANNED) truncated = true;
  return { query, hits, truncated };
}

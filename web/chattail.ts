// The end of a chat for loading it ahead (App.tsx prefetch): a task not open yet needs only its last events and its
// cards, not a long history. The open task loads in full (`GET /api/tasks/<id>/events` without `tail`). Pure; shared
// with the server (routes/tasks.ts); tested in chattail.test.ts.

/** How many of the last events a chat loaded ahead keeps. */
export const CHAT_TAIL = 60;

type Ev = { id: string; kind: string };

/**
 * The last `n` events, plus the newest question card and done card when they are older (the dock and the list read
 * them). `older`: how many events were left out (0 = the whole chat).
 */
export function chatTail<E extends Ev>(events: E[], n = CHAT_TAIL): { events: E[]; older: number } {
  if (events.length <= n) return { events, older: 0 };
  const cut = events.length - n;
  const keep: E[] = [];
  for (const kind of ['ask', 'done']) {
    for (let i = cut - 1; i >= 0; i--) {
      if (events[i].kind !== kind) continue;
      if (!events.slice(cut).some((e) => e.kind === kind)) keep.push(events[i]);
      break;
    }
  }
  keep.sort((a, b) => events.indexOf(a) - events.indexOf(b));
  return { events: [...keep, ...events.slice(cut)], older: cut - keep.length };
}

/** A tail answer's `tail` parameter: a whole number from 1 to 1000, else none (the whole chat). */
export function tailParam(v: string | null): number | undefined {
  const n = v ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 1000 ? n : undefined;
}

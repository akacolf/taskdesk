// The Inbox's search (docs/inbox.md "Search"), like Superhuman's: `/` in the list, every conversation the Inbox knows
// (Inbox, Archive, Later), filtered while the person types. Pure, shared by the page (web/InboxPage.tsx) and the service
// (server/routes/inbox.ts: the same match over whole threads, and the query the channels' own search gets).
//
// The query: plain words and "quoted phrases" (all must match, any order, upper/lower case and accents do not count),
// -word (must not match), from:, to:, cc: (as to:), subject:, is:unread, is:read, is:starred, has:attachment,
// in:inbox, in:done (in:archive), in:later (in:snoozed), in:anywhere, and Gmail's dates: after:, before: (2026/12/01,
// 2026-12-01, 12/01/2026 or Unix seconds; older: and newer: too) and older_than:, newer_than: (2d, 3m, 1y). A value may be
// quoted: from:"Jane Weber". Gmail's other operators (label:, …) are left to Gmail's own search of the whole mailbox.
import type { InboxMessage, InboxThread } from "./inbox-rules.ts";
import { fold, foldMap, hitParts } from "./search.ts";
import { instantOf, wallOf } from "./wallclock.ts";

export type InboxSearch = {
  /** Plain words and phrases, normalized (norm). */
  terms: string[];
  /** -word: none may match. */
  not: string[];
  from: string[];
  notFrom: string[];
  to: string[];
  notTo: string[];
  subject: string[];
  notSubject: string[];
  unread?: boolean;
  starred?: boolean;
  attachment?: boolean;
  in?: "inbox" | "done" | "snoozed";
  /** -in:later can accompany a view such as in:done in either order. */
  excludeLater?: boolean;
  /** after: and newer_than: (ms, from then on) and before: and older_than: (ms, up to then): a conversation matches
   *  when one of its messages is in between, as in Gmail. */
  after?: number;
  before?: number;
  /** The tokens as typed (the channels' own search gets them). */
  tokens: Token[];
};

type Token = { raw: string; neg: boolean; key: string | null; value: string };

/** The shared folding rule, also used for Inbox operator values. */
export const norm = fold;
const searchText = (text: string) => fold(text).replace(/ +/g, " ");

const TOKEN = /(-?)(?:([a-z_]+):)?(?:"([^"]*)"?|(\S+))/gi;
/** Operators: the Inbox's own and Gmail's. "re:" or "Note:" is a plain word. */
const OPERATORS = new Set(["from", "to", "cc", "bcc", "subject", "is", "has", "in", "label", "after", "before", "older", "newer", "older_than", "newer_than", "category", "filename", "larger", "smaller", "size", "list", "deliveredto", "rfc822msgid", "around"]);

function tokens(q: string): Token[] {
  const out: Token[] = [];
  for (const m of q.replace(/[“”„]/g, '"').matchAll(TOKEN)) {
    const key = m[2] ? m[2].toLowerCase() : null;
    const value = m[3] ?? m[4] ?? "";
    if (key && !OPERATORS.has(key)) {
      out.push({ raw: m[0], neg: m[1] === "-", key: null, value: m[0].slice(m[1].length).replace(/"/g, "") });
      continue;
    }
    if (!value.trim()) continue;
    out.push({ raw: m[0], neg: m[1] === "-", key, value });
  }
  return out;
}

/** Keep the fields needed by from: and to: when the list omits older messages. */
export function searchParticipants(messages: InboxMessage[]) {
  const from = new Set<string>();
  const to = new Set<string>();
  let sent = false;
  let received = false;
  for (const m of messages) {
    if (m.fromMe) sent = true;
    else {
      received = true;
      from.add(m.from);
      if (m.addr) from.add(m.addr);
    }
    if (m.to) to.add(m.to);
  }
  return { from: [...from].join("\n"), to: [...to].join("\n"), sent, received };
}

const DAY = 86_400_000;
/** The start of a day on the wall clock of `tz` (the runtime's own zone without one), as an instant. */
const dayStart = (y: number, m: number, d: number, tz: string | undefined): number | null => {
  const wall = Date.UTC(y, m - 1, d);
  const back = new Date(wall);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return instantOf(wall, -Infinity, tz);
};

/** A date of after: or before:, as Gmail takes it: 2026/12/01, 2026-12-01, 2026/12/1, 12/01/2026 (month first, as
 *  Gmail reads it) or Unix seconds. The start of that day where the person is. Null: no date. */
export function searchDate(v: string, tz?: string): number | null {
  const x = v.trim();
  if (/^\d{9,11}$/.test(x)) return Number(x) * 1000;
  let m = x.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (m) return dayStart(+m[1], +m[2], +m[3], tz);
  m = x.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return dayStart(+m[3], +m[1], +m[2], tz);
  return null;
}

/** The instant `v` before `now` for older_than: and newer_than: (2d, 3m, 1y; Gmail's units), on the wall clock of `tz`
 *  for months and years. Null: no such span. */
export function searchAgo(v: string, now: number, tz?: string): number | null {
  const m = v.trim().toLowerCase().match(/^(\d{1,4})([dmy])$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2] === "d") return now - n * DAY;
  const wall = new Date(wallOf(now, tz));
  wall.setUTCMonth(wall.getUTCMonth() - (m[2] === "m" ? n : 12 * n));
  return now - (wallOf(now, tz) - wall.getTime());
}

/** Reads what the person typed. `now` and `tz` (the person's time zone, else the runtime's) place its dates. Pure. */
export function parseSearch(q: string, now = Date.now(), tz?: string): InboxSearch {
  const s: InboxSearch = { terms: [], not: [], from: [], notFrom: [], to: [], notTo: [], subject: [], notSubject: [], tokens: tokens(q) };
  const from = (at: number | null) => at !== null && (s.after = Math.max(s.after ?? -Infinity, at));
  const until = (at: number | null) => at !== null && (s.before = Math.min(s.before ?? Infinity, at));
  for (const t of s.tokens) {
    const v = searchText(t.value.trim());
    if (!t.key) {
      if (!/[\p{L}\p{N}]/u.test(v)) continue;
      (t.neg ? s.not : s.terms).push(v);
      continue;
    }
    if (!v) continue;
    if (t.key === "from") (t.neg ? s.notFrom : s.from).push(v);
    else if (t.key === "to" || t.key === "cc") (t.neg ? s.notTo : s.to).push(v);
    else if (t.key === "subject") (t.neg ? s.notSubject : s.subject).push(v);
    else if (t.key === "is" && (v === "unread" || v === "read")) s.unread = (v === "unread") !== t.neg;
    else if (t.key === "is" && v === "starred") s.starred = !t.neg;
    else if (t.key === "has" && (v === "attachment" || v === "attachments")) s.attachment = !t.neg;
    else if (t.key === "in" && v === "inbox") s.in = t.neg ? "done" : "inbox";
    else if (t.key === "in" && (v === "done" || v === "archive" || v === "archived")) s.in = t.neg ? "inbox" : "done";
    else if (t.key === "in" && (v === "later" || v === "snoozed")) {
      if (t.neg) s.excludeLater = true;
      else s.in = "snoozed";
    }
    else if (!t.neg && (t.key === "after" || t.key === "newer")) from(searchDate(v, tz));
    else if (!t.neg && (t.key === "before" || t.key === "older")) until(searchDate(v, tz));
    else if (!t.neg && t.key === "newer_than") from(searchAgo(v, now, tz));
    else if (!t.neg && t.key === "older_than") until(searchAgo(v, now, tz));
    // Anything else (label:, in:anywhere, -after:, …) only Gmail's own search reads.
  }
  return s;
}

/** Whether the query asks for anything the Inbox can check itself. */
export const searchesLocally = (s: InboxSearch) =>
  !!(s.terms.length || s.not.length || s.from.length || s.notFrom.length || s.to.length || s.notTo.length || s.subject.length || s.notSubject.length || s.unread !== undefined || s.starred !== undefined || s.attachment !== undefined || s.in || s.excludeLater || s.after !== undefined || s.before !== undefined);

const has = (hay: string, v: string) => searchText(hay).includes(v);
const ADDRESS = /(?<![\w.+'-])([\w.+'-]+)@[a-z0-9.-]+/g;
/** A value shaped like a domain that is also an address's whole local part, "jane.doe" for jane.doe@example.com, and whose
 *  words are the person's name there ("Jane Doe", "Doe, Jane"). The name keeps a lookalike out: github.com@evil.example
 *  does not match from:github.com unless it also calls itself "Github Com". */
const namedLocalPart = (hay: string, v: string) => {
  const h = norm(hay);
  if (![...h.matchAll(ADDRESS)].some((m) => m[1] === v)) return false;
  const words = new Set(h.replace(ADDRESS, " ").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return v.split(".").every((w) => words.has(w));
};
/** A from:/to: value. A bare domain matches only an address's own domain or a subdomain of it (not
 *  evil-example.com or example.com.attacker.net), or a named person's whole local part (`namedLocalPart`: from:jane.doe);
 *  anything else matches as text. */
const personHas = (hay: string, v: string) =>
  /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(v)
    ? (norm(hay).match(/@[a-z0-9.-]+/g) ?? []).some((a) => { const d = a.slice(1).replace(/\.+$/, ""); return d === v || d.endsWith(`.${v}`); }) ||
      namedLocalPart(hay, v)
    : has(hay, v);
const textOf = (m: InboxMessage) => [m.from, m.addr ?? "", m.text, m.to ?? "", ...(m.files ?? [])].join("\n");

/** Whether one conversation matches. `t.starred` counts where the caller knows it (the Inbox does not keep it). Pure. */
export function matchThread(t: InboxThread & { starred?: boolean }, s: InboxSearch, now: number): boolean {
  if (!searchesLocally(s)) return false;
  const snoozed = !!t.snoozeUntil && t.snoozeUntil > now;
  if (s.in === "snoozed" && !snoozed) return false;
  if (s.excludeLater && snoozed) return false;
  if (s.in === "done" && (t.state !== "done" || snoozed)) return false;
  if (s.in === "inbox" && (t.state === "done" || snoozed)) return false;
  if (s.unread !== undefined && !!t.unread !== s.unread) return false;
  if (s.starred !== undefined && !!t.starred !== s.starred) return false;
  if (s.attachment !== undefined && t.messages.some((m) => m.files?.length) !== s.attachment) return false;
  if (s.after !== undefined || s.before !== undefined) {
    const after = s.after ?? -Infinity;
    const before = s.before ?? Infinity;
    const times = t.messages.length ? t.messages.map((m) => m.at) : [t.lastAt ?? t.updatedAt];
    if (!times.some((at) => at >= after && at < before)) return false;
  }
  const subject = t.subject ?? "";
  if (!s.subject.every((v) => has(subject, v))) return false;
  if (s.notSubject.some((v) => has(subject, v))) return false;
  if (s.from.length || s.notFrom.length || s.to.length || s.notTo.length) {
    const p = t.searchParticipants ?? searchParticipants(t.messages);
    const senders = [...t.people, p.from].join("\n");
    const from = (v: string) => (v === "me" ? p.sent : personHas(senders, v));
    const to = (v: string) => (v === "me" ? p.received : personHas(p.to, v));
    if (!s.from.every(from) || s.notFrom.some(from)) return false;
    if (!s.to.every(to) || s.notTo.some(to)) return false;
  }
  if (s.terms.length || s.not.length) {
    const hay = searchText([subject, t.people.join("\n"), t.summary ?? "", ...t.messages.map(textOf)].join("\n"));
    if (!s.terms.every((v) => hay.includes(v))) return false;
    if (s.not.some((v) => hay.includes(v))) return false;
  }
  return true;
}

/** The conversations that match, newest first. Pure. */
export function searchThreads<T extends InboxThread>(threads: T[], q: string | InboxSearch, now: number): T[] {
  const s = typeof q === "string" ? parseSearch(q) : q;
  if (!searchesLocally(s)) return [];
  return threads.filter((t) => matchThread(t, s, now)).sort((a, b) => (b.lastAt ?? b.updatedAt) - (a.lastAt ?? a.updatedAt));
}

/** The words a row marks: every plain word and phrase, and the values of from:, to: and subject:. */
export const marksOf = (s: InboxSearch) => [...new Set([...s.terms, ...s.from, ...s.to, ...s.subject].filter((v) => v && v !== "me"))];

/** `text` in parts, the found words marked (`hit`), matched without case and accents. Pure. */
export const highlight = (text: string, words: string[]) => hitParts(text, words);

/** The row's gray line for a search: the newest message that has a searched word, cut around it ("…around the word"),
 *  or null when none has one (the row shows its usual line). Pure. */
export function snippetOf(t: Pick<InboxThread, "messages">, words: string[], width = 160): string | null {
  if (!words.length) return null;
  for (const m of [...t.messages].reverse()) {
    const text = m.text.replace(/\s+/g, " ").trim();
    const map = foldMap(text);
    const found = Math.min(...words.map((w) => map.text.indexOf(w)).filter((i) => i >= 0));
    const at = map.from[found];
    if (at === undefined) continue;
    const start = at > 40 ? text.lastIndexOf(" ", at - 30) + 1 || at - 30 : 0;
    return (start > 0 ? "…" : "") + text.slice(start, start + width);
  }
  return null;
}

/** The query Gmail's own search gets: as typed (Gmail knows from:, to:, subject:, is:, has:, quotes, -word, after:, …),
 *  with the Inbox's own words in its terms: in:done → -in:inbox; in:later has no Gmail meaning (its snooze archives).
 *  Pure. */
export function gmailQuery(q: string): string {
  return tokens(q)
    .map((t) => {
      if (t.key !== "in") return t.raw;
      const v = norm(t.value);
      if (v === "done" || v === "archive" || v === "archived") return t.neg ? "in:inbox" : "-in:inbox";
      if (v === "later" || v === "snoozed") return "";
      return t.raw;
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** The query Slack's search gets: the plain words, phrases and -words (Slack's from: wants a member id, and the
 *  Inbox's other operators mean nothing there), and the dates as Slack's after: and before:, which take whole days and
 *  leave both out (so after: is the day before). Empty: Slack is not asked, also when only dates are left. Pure. */
export function slackQuery(q: string, now = Date.now(), tz?: string): string {
  const words = tokens(q)
    .filter((t) => !t.key && t.value.trim())
    .map((t) => (t.raw.includes('"') ? `${t.neg ? "-" : ""}"${t.value.replace(/"/g, "")}"` : t.raw));
  if (!words.length) return "";
  const s = parseSearch(q, now, tz);
  const day = (at: number) => new Date(wallOf(at, tz)).toISOString().slice(0, 10);
  // A bound inside a day (newer_than:, Unix seconds) widens to that whole day; the Inbox's own match is exact.
  if (s.after !== undefined) words.push(`after:${day(s.after - DAY)}`);
  if (s.before !== undefined) words.push(`before:${day(s.before + DAY - 1)}`);
  return words.join(" ").trim();
}

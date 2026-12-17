// The Inbox's search (web/inboxsearch.ts): the query, the match over every conversation, the marks and the queries the
// channels' own search gets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gmailQuery, highlight, marksOf, matchThread, parseSearch, searchAgo, searchDate, searchThreads, slackQuery, snippetOf } from "./inboxsearch.ts";
import type { InboxThread } from "./inbox-rules.ts";

const now = 1_800_000_000_000;
const th = (id: string, over: Partial<InboxThread> = {}): InboxThread => ({
  id,
  source: "g",
  ext: id,
  people: ["Jane Weber"],
  subject: "Pilot price",
  messages: [{ id: `${id}-1`, from: "Jane Weber", at: now - 1000, text: "Can we talk about the price on Friday?", to: "tim@example.com" }],
  state: "needs",
  updatedAt: now,
  lastAt: now - 1000,
  ...over,
});

test("parseSearch: words, phrases, -words and operators; unknown prefixes stay words", () => {
  const s = parseSearch('Preis "next week" -spam from:"Jane Weber" to:me subject:Pilot is:unread has:attachment in:done re:hello');
  assert.deepEqual(s.terms, ["preis", "next week", "re:hello"]);
  assert.deepEqual(s.not, ["spam"]);
  assert.deepEqual(s.from, ["jane weber"]);
  assert.deepEqual(s.to, ["me"]);
  assert.deepEqual(s.subject, ["pilot"]);
  assert.equal(s.unread, true);
  assert.equal(s.attachment, true);
  assert.equal(s.in, "done");
  assert.equal(parseSearch("is:read").unread, false);
  assert.equal(parseSearch("-is:unread").unread, false);
  assert.equal(parseSearch("in:archive").in, "done");
  assert.equal(parseSearch("in:later").in, "snoozed");
  assert.equal(parseSearch("is:starred").starred, true);
  assert.deepEqual(parseSearch("  -  ").terms, [], "nothing to search");
  assert.deepEqual(parseSearch("-from:jane").notFrom, ["jane"]);
  assert.deepEqual(parseSearch("-from:jane").from, []);
  assert.deepEqual(parseSearch("-to:max").notTo, ["max"]);
  assert.deepEqual(parseSearch("-subject:pilot").notSubject, ["pilot"]);
  assert.equal(parseSearch("-in:later").excludeLater, true);
});

test("matchThread: all words in any order, case and accents do not count", () => {
  const t = th("a", { messages: [{ id: "m", from: "José Müller", at: now, text: "Das Angebot für Straße 5" }], people: ["José Müller"] });
  assert.ok(matchThread(t, parseSearch("angebot JOSE"), now));
  assert.ok(matchThread(t, parseSearch("mueller") , now) === false, "ü is u, not ue");
  assert.ok(matchThread(t, parseSearch("muller strasse"), now));
  assert.ok(matchThread(t, parseSearch('"fur strasse"'), now));
  assert.ok(!matchThread(t, parseSearch('"strasse fur"'), now), "a phrase keeps its order");
  assert.ok(!matchThread(t, parseSearch("angebot -strasse"), now));
  assert.ok(!matchThread(t, parseSearch(""), now), "an empty query matches nothing");
});

test("matchThread: from:, to:, subject:, is:unread, has:attachment, in:", () => {
  const mine = th("m", { messages: [{ id: "1", from: "Jane Weber", at: now, text: "hi", to: "tim@example.com" }, { id: "2", from: "Tim", fromMe: true, at: now + 1, text: "ok", to: "jane@example.com", files: ["offer.pdf"] }], unread: true });
  assert.ok(matchThread(mine, parseSearch("from:jane"), now));
  assert.ok(!matchThread(mine, parseSearch("from:tim"), now), "from: is someone else's message (or from:me)");
  assert.ok(matchThread(mine, parseSearch("from:me"), now));
  assert.ok(matchThread(mine, parseSearch("to:jane@example.com"), now));
  assert.ok(matchThread(mine, parseSearch("subject:pilot"), now));
  assert.ok(!matchThread(mine, parseSearch("subject:friday"), now));
  assert.ok(matchThread(mine, parseSearch("is:unread"), now));
  assert.ok(!matchThread(mine, parseSearch("is:read"), now));
  assert.ok(matchThread(mine, parseSearch("has:attachment"), now));
  assert.ok(matchThread(mine, parseSearch("offer.pdf"), now), "attachment names are searched");
  assert.ok(!matchThread(th("x"), parseSearch("has:attachment"), now));
  assert.ok(matchThread(mine, parseSearch("in:inbox"), now));
  assert.ok(!matchThread(mine, parseSearch("in:done"), now));
  assert.ok(matchThread(th("d", { state: "done" }), parseSearch("in:done price"), now));
  const later = th("l", { snoozeUntil: now + 60_000 });
  assert.ok(matchThread(later, parseSearch("in:later"), now));
  assert.ok(!matchThread(later, parseSearch("in:inbox"), now));
  assert.ok(!matchThread(th("s"), parseSearch("is:starred"), now), "the Inbox does not know stars: Gmail's search finds them");
  assert.ok(matchThread({ ...th("s"), starred: true }, parseSearch("is:starred"), now));
});

test("matchThread: -from:, -to:, -subject:, -in:later keep their negation", () => {
  const mine = th("m", { messages: [{ id: "1", from: "Jane Weber", at: now, text: "hi", to: "tim@example.com" }, { id: "2", from: "Tim", fromMe: true, at: now + 1, text: "ok", to: "jane@example.com" }], unread: true });
  assert.ok(!matchThread(mine, parseSearch("-from:jane"), now), "Jane's thread excluded");
  assert.ok(matchThread(mine, parseSearch("-from:bob"), now));
  assert.ok(!matchThread(mine, parseSearch("-from:me"), now), "-from:me: own replies excluded");
  assert.ok(!matchThread(mine, parseSearch("-to:jane@example.com"), now));
  assert.ok(matchThread(mine, parseSearch("-to:nobody@example.com"), now));
  assert.ok(!matchThread(mine, parseSearch("-subject:pilot"), now));
  assert.ok(matchThread(mine, parseSearch("-subject:invoice"), now));
  const later = th("l", { snoozeUntil: now + 60_000 });
  assert.ok(!matchThread(later, parseSearch("-in:later"), now));
  assert.ok(matchThread(mine, parseSearch("-in:later"), now), "not snoozed: inbox or done");
  assert.ok(matchThread(th("d", { state: "done" }), parseSearch("-in:later"), now));
});

test("matchThread: a domain in from:/to: matches the address's own domain, not lookalikes", () => {
  const from = (addr: string) => th(addr, { people: ["Example"], messages: [{ id: "1", from: "Example", addr, at: now, text: "hi", to: `Tim <tim@${addr.split("@")[1]}>` }] });
  for (const q of ["from:example.com", "to:example.com"]) {
    assert.ok(matchThread(from("news@example.com"), parseSearch(q), now));
    assert.ok(matchThread(from("news@mail.example.com"), parseSearch(q), now));
    assert.ok(!matchThread(from("news@evil-example.com"), parseSearch(q), now), q); // private-scan: allow made-up lookalike domain
    assert.ok(!matchThread(from("news@example.com.attacker.net"), parseSearch(q), now), q); // private-scan: allow made-up lookalike domain
  }
});

test("matchThread: from:/to: with a first.last local part finds that person, a lookalike sender does not", () => {
  const jane = th("j", { people: ["Jane Doe"], messages: [{ id: "1", from: "Jane Doe", addr: "jane.doe@example.com", at: now, text: "hi", to: "Tim Berg <tim.berg@example.com>" }] });
  assert.ok(matchThread(jane, parseSearch("from:jane.doe"), now));
  assert.ok(matchThread(jane, parseSearch("from:Jane.Doe"), now));
  assert.ok(!matchThread(jane, parseSearch("-from:jane.doe"), now), "-from: excludes her thread");
  assert.ok(matchThread(jane, parseSearch("to:tim.berg"), now));
  assert.ok(!matchThread(jane, parseSearch("from:tim.berg"), now), "from: is the sender only");
  assert.ok(!matchThread(jane, parseSearch("from:doe.jane"), now), "not the whole local part");
  const doeFirst = th("d", { people: ["Doe, Jane"], messages: [{ id: "1", from: "Doe, Jane", addr: "jane.doe@example.com", at: now, text: "hi" }] });
  assert.ok(matchThread(doeFirst, parseSearch("from:jane.doe"), now));
  // A local part that only looks like a domain still needs the name: github.com@evil.example is not from:github.com.
  const spoof = th("s", { people: ["Security Team"], messages: [{ id: "1", from: "Security Team", addr: "github.com@evil.example", at: now, text: "hi" }] }); // private-scan: allow made-up lookalike address
  assert.ok(!matchThread(spoof, parseSearch("from:github.com"), now));
});

test("searchThreads: -in:later preserves the selected view in either order", () => {
  const rows = [th("active"), th("done", { state: "done" }), th("later", { snoozeUntil: now + 60_000 })];
  for (const [scope, expected] of [["in:done", ["done"]], ["in:inbox", ["active"]], ["in:later", []]] as const) {
    for (const q of [`${scope} -in:later`, `-in:later ${scope}`]) {
      assert.deepEqual(searchThreads(rows, q, now).map((t) => t.id), expected, q);
    }
  }
});

test("searchThreads: every view, newest first", () => {
  const list = [th("old", { lastAt: now - 5000 }), th("done", { state: "done", lastAt: now - 100 }), th("later", { snoozeUntil: now + 1, lastAt: now - 50 }), th("other", { subject: "Lunch", messages: [] , people: ["Bob"] })];
  assert.deepEqual(searchThreads(list, "price", now).map((t) => t.id), ["later", "done", "old"]);
  assert.deepEqual(searchThreads(list, "", now), []);
});

test("highlight and snippetOf: the found words marked, accents too", () => {
  assert.deepEqual(highlight("Café Müller", ["muller"]), [{ text: "Café ", hit: false }, { text: "Müller", hit: true }]);
  assert.deepEqual(highlight("Preis price", ["price"]), [{ text: "Preis ", hit: false }, { text: "price", hit: true }]);
  assert.deepEqual(highlight("abc", []), [{ text: "abc", hit: false }]);
  // An emoji before the match does not shift the marked text.
  assert.deepEqual(highlight("😀 café time", ["cafe"]), [{ text: "😀 ", hit: false }, { text: "café", hit: true }, { text: " time", hit: false }]);
  assert.deepEqual(highlight("a 😀 b cafe", ["cafe"]), [{ text: "a 😀 b ", hit: false }, { text: "cafe", hit: true }]);
  assert.deepEqual(marksOf(parseSearch("price from:jane from:me is:unread")), ["price", "jane"]);
  const t = th("a", { messages: [{ id: "1", from: "J", at: 1, text: `${"word ".repeat(30)}the contract is ready` }, { id: "2", from: "J", at: 2, text: "thanks" }] });
  const sn = snippetOf(t, ["contract"])!;
  assert.match(sn, /^…/);
  assert.match(sn, /the contract is ready$/);
  assert.equal(snippetOf(t, ["nothing"]), null);
});

test("gmailQuery and slackQuery: what the channels' own search gets", () => {
  assert.equal(gmailQuery('from:jane "next week" is:unread after:2026/01/01'), 'from:jane "next week" is:unread after:2026/01/01');
  assert.equal(gmailQuery("price in:done"), "price -in:inbox");
  assert.equal(gmailQuery("price in:later"), "price");
  assert.equal(slackQuery('price "next week" -spam from:jane is:unread'), 'price "next week" -spam');
  assert.equal(slackQuery("is:unread"), "");
});

test("matchThread: a plain search finds the sender's address, also when the sender has a display name (#2229)", () => {
  const msg = (id: string, from: string, addr: string) => ({ id, from, addr, at: now - 1000, text: "Your invoice is attached." });
  const nov = th("nov", { subject: "Invoice November", people: ["billing@example.com"], messages: [msg("nov-1", "billing@example.com", "billing@example.com")] });
  const dec = th("dec", { subject: "Invoice December", people: ["Accounts Team"], messages: [msg("dec-1", "Accounts Team", "billing@example.com")] });
  assert.ok(matchThread(dec, parseSearch("from:billing@example.com"), now), "from: checks the address");
  assert.ok(matchThread(dec, parseSearch("billing@example.com"), now), "a plain search checks the address too");
  assert.deepEqual(searchThreads([nov, dec], "billing@example.com", now).map((t) => t.id).sort(), ["dec", "nov"]);
});

test("quoted Inbox phrases use the shared accent and whitespace rules", () => {
  const thread = th("1", { subject: "Café   price" });
  assert.ok(matchThread(thread, parseSearch('subject:"cafe price"'), now));
  assert.ok(matchThread(thread, parseSearch('"cafe  price"'), now));
});

test("searchDate and searchAgo: Gmail's date forms, the day's start where the person is", () => {
  const utc = Date.UTC(2026, 11, 1);
  assert.equal(searchDate("2026/12/01", "UTC"), utc);
  assert.equal(searchDate("2026-12-1", "UTC"), utc);
  assert.equal(searchDate("12/01/2026", "UTC"), utc, "month first, as Gmail reads it");
  assert.equal(searchDate("2026/12/01", "Europe/Berlin"), utc - 3600_000);
  assert.equal(searchDate("2026/12/01", "America/New_York"), utc + 5 * 3600_000);
  assert.equal(searchDate("1764547200", "UTC"), 1764547200_000, "Unix seconds");
  assert.equal(searchDate("2026/02/30", "UTC"), null, "no such day");
  assert.equal(searchDate("yesterday", "UTC"), null);
  const at = Date.UTC(2026, 11, 17, 12);
  assert.equal(searchAgo("2d", at, "UTC"), at - 2 * 86_400_000);
  assert.equal(searchAgo("1M", at, "UTC"), Date.UTC(2026, 10, 17, 12));
  assert.equal(searchAgo("1y", at, "UTC"), Date.UTC(2025, 11, 17, 12));
  assert.equal(searchAgo("2w", at, "UTC"), null, "Gmail has d, m and y");
});

test("after:, before:, newer_than: and older_than: match a conversation with a message in between", () => {
  const t = th("1", { messages: [{ id: "a", from: "Jane Weber", at: Date.UTC(2026, 10, 20, 9), text: "First price" }, { id: "b", from: "Jane Weber", at: Date.UTC(2026, 11, 3, 9), text: "Second" }] });
  const hit = (q: string, at = Date.UTC(2026, 11, 17, 12)) => matchThread(t, parseSearch(q, at, "UTC"), at);
  assert.equal(hit("after:2026/12/01"), true);
  assert.equal(hit("after:2026/12/04"), false);
  assert.equal(hit("before:2026/11/21"), true);
  assert.equal(hit("before:2026/11/20"), false, "before: leaves its own day out, as Gmail does");
  assert.equal(hit("after:2026/11/21 before:2026/12/03"), false, "a message in between, not one on each side");
  assert.equal(hit("after:2026/11/21 before:2026/12/04"), true);
  assert.equal(hit("newer_than:20d"), true);
  assert.equal(hit("newer_than:10d"), false);
  assert.equal(hit("older_than:1m"), false);
  assert.equal(hit("older_than:20d"), true);
  assert.equal(hit("price newer_than:10d"), false, "with words, both must match");
  assert.equal(hit("price newer_than:30d"), true);
  assert.equal(hit("-after:2026/12/04"), false, "-after: is Gmail's alone");
  assert.equal(hit("after:someday"), false, "no date: nothing to check here");
  // A date alone is a search of its own now: the known conversations of that time.
  const found = searchThreads([t, th("2", { messages: [{ id: "c", from: "Tim", at: Date.UTC(2026, 11, 16), text: "Hi" }] })], parseSearch("newer_than:7d", Date.UTC(2026, 11, 17), "UTC"), Date.UTC(2026, 11, 17));
  assert.deepEqual(found.map((x) => x.id), ["2"]);
});

test("slackQuery: dates as Slack's whole-day after: and before:", () => {
  const at = Date.UTC(2026, 11, 17, 12);
  assert.equal(slackQuery("price after:2026/12/01 before:2026/12/05", at, "UTC"), "price after:2026-11-30 before:2026-12-05");
  assert.equal(slackQuery("price newer_than:2d", at, "UTC"), "price after:2026-12-14", "the whole day of the bound");
  assert.equal(slackQuery("price older_than:2d", at, "UTC"), "price before:2026-12-16");
  assert.equal(slackQuery("after:2026/12/01", at, "UTC"), "", "dates alone do not ask Slack");
  assert.equal(slackQuery("price after:2026/12/01", at, "Asia/Tokyo"), "price after:2026-11-30", "the person's day");
});

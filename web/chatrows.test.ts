import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedRows, newRowCache, rowNoticeStamp, sameItem } from "./chatrows.ts";
import type { ChatItem, Ev, Item } from "./chatitems.ts";

const ev = (id: string) => ({ type: "event", ev: { id, kind: "assistant", text: id, at: 0 } }) as unknown as Item;

test("older rows are reused, the live tail and changed events are drawn again", () => {
  const cache = newRowCache();
  const items = Array.from({ length: 10 }, (_, i) => ev(`e${i}`));
  let drawn: string[] = [];
  const draw = (it: Item) => (drawn.push(it.type === "event" ? it.ev.id : it.id), [it.type === "event" ? it.ev.id : it.id]);
  const o = { slow: ["a"], keep: () => true, tail: 3 };
  const first = cachedRows(cache, items, draw, o);
  assert.equal(drawn.length, 10);
  drawn = [];
  const changed = [...items];
  changed[2] = ev("e2"); // a new object for the same event: drawn again
  const second = cachedRows(cache, changed, draw, o);
  assert.deepEqual(drawn, ["e2", "e7", "e8", "e9"]);
  assert.equal(second[0], first[0]);
  assert.notEqual(second[2], first[2]);
});

test("a change of the shared settings draws every row again; keep=false never reuses", () => {
  const cache = newRowCache();
  const items = Array.from({ length: 6 }, (_, i) => ev(`e${i}`));
  let n = 0;
  const draw = () => [n++];
  cachedRows(cache, items, draw, { slow: [1], keep: () => true, tail: 0 });
  n = 0;
  cachedRows(cache, items, draw, { slow: [2], keep: () => true, tail: 0 });
  assert.equal(n, 6);
  n = 0;
  cachedRows(cache, items, draw, { slow: [2], keep: (it) => it.type === "event" && it.ev.id !== "e1", tail: 0 });
  assert.equal(n, 1);
});

test("tool groups match by their tools", () => {
  const t = [{ id: "t1" }, { id: "t2" }] as never[];
  assert.ok(sameItem({ type: "tools", id: "g", tools: t }, { type: "tools", id: "g", tools: [...t] }));
  assert.ok(!sameItem({ type: "tools", id: "g", tools: t }, { type: "tools", id: "g", tools: [t[0]] }));
});

test("an older row whose own time label moved on is drawn again (#2351)", () => {
  const cache = newRowCache();
  const items = [ev("old"), ev("new")];
  let label = "now";
  let drawn: string[] = [];
  const draw = (it: Item) => (drawn.push(it.type === "event" ? it.ev.id : it.id), [label]);
  const o = { slow: [], keep: () => true, tail: 1, stamp: () => label };
  cachedRows(cache, items, draw, o);
  drawn = [];
  cachedRows(cache, items, draw, o);
  assert.deepEqual(drawn, ["new"], "same label: the older row is reused");
  label = "1h";
  drawn = [];
  cachedRows(cache, items, draw, o);
  assert.deepEqual(drawn, ["old", "new"]);
});


test("a cached overlap row follows appended, updated and removed alerts", () => {
  const overlap = (id: string): Ev<"activity"> => ({ id, kind: "activity", at: 0, text: id, act: "overlap" });
  const first = overlap("first");
  const second = overlap("second");
  const cache = newRowCache();
  const render = (overlaps?: Ev<"activity">[]) => cachedRows(
    cache, [{ type: "event", ev: first, overlaps } as const],
    (row) => [row.overlaps?.map((e) => e.text).join(",") ?? row.ev.text],
    { slow: [], keep: () => true, tail: 0 },
  )[0];

  const single = render();
  const grouped = render([first, second]);
  assert.deepEqual(grouped, ["first,second"]);
  assert.equal(render([first, second]), grouped);
  assert.deepEqual(render([first, { ...second, text: "updated" }]), ["first,updated"]);
  assert.deepEqual(render(), single);
});

test("older notices, including folded ones, are redrawn as their actions become unavailable", () => {
  const cache = newRowCache();
  const previous = ev("previous");
  const notice = { type: "event", ev: { kind: "status", id: "notice", at: 0, text: "Waiting" } } as const;
  const rows: ChatItem[] = [
    previous, notice,
    { type: "turn", id: "turn", items: [notice], ms: 0, stopped: false },
    { type: "turn", id: "lazy", foldId: "lazy", items: [], ms: 0, stopped: false },
  ];
  const render = (active: Set<string>) => {
    const stamp = (row: ChatItem) => rowNoticeStamp(row, active);
    return cachedRows(cache, rows, (row) => [stamp(row)], { slow: [], keep: () => true, tail: 0, stamp });
  };
  const before = render(new Set(["notice"]));
  const after = render(new Set());
  assert.deepEqual(before, [[""], ["notice"], ["notice"], ["notice"]]);
  assert.deepEqual(after, [[""], [""], [""], [""]]);
  assert.equal(after[0], before[0]);
  assert.deepEqual(render(new Set(["notice"])), before);
});

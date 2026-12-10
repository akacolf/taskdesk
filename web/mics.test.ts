import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dropEntry, firstMic, mergeOrder, moveEntry, loadOrder } from "./mics.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./mics.cases.json", import.meta.url), "utf8")) as { name: string; order: string[]; devices: [string, string][]; want: string | null }[];
const devs = (l: [string, string][]) => l.map(([deviceId, label]) => ({ deviceId, label, kind: "audioinput" }));

for (const c of cases) test(`firstMic: ${c.name}`, () => assert.equal(firstMic(c.order, devs(c.devices)).deviceId, c.want));

test("mergeOrder: the default always in, new microphones at the end, no duplicates", () => {
  assert.deepEqual(mergeOrder([], devs([["a", "A"], ["b", "B"]])), ["default", "A", "B"]);
  assert.deepEqual(mergeOrder(["B", "default"], devs([["a", "A"], ["b", "B"], ["b2", "B"]])), ["B", "default", "A"]);
  assert.deepEqual(mergeOrder(["Old"], []), ["default", "Old"]);
});

test("moveEntry, loadOrder", () => {
  assert.deepEqual(moveEntry(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
  assert.deepEqual(moveEntry(["a", "b"], 0, -1), ["a", "b"]);
  assert.deepEqual(loadOrder({ getItem: () => "nope" }), []);
  assert.deepEqual(loadOrder({ getItem: () => '["default", 3, "A"]' }), ["default", "A"]);
});

test("dropEntry: into the gap before an entry, or at the end", () => {
  assert.deepEqual(dropEntry(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(dropEntry(["a", "b", "c"], 0, 3), ["b", "c", "a"]);
  assert.deepEqual(dropEntry(["a", "b", "c"], 0, 2), ["b", "a", "c"]);
  assert.deepEqual(dropEntry(["a", "b", "c"], 1, 1), ["a", "b", "c"]);
  assert.deepEqual(dropEntry(["a", "b"], 5, 0), ["a", "b"]);
});

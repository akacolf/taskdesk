import assert from "node:assert/strict";
import { test } from "node:test";
import { readHidden, setHidden } from "./sidehide.ts";

test("readHidden: nothing, broken or unknown input hides nothing", () => {
  assert.deepEqual(readHidden(null), []);
  assert.deepEqual(readHidden(""), []);
  assert.deepEqual(readHidden("{"), []);
  assert.deepEqual(readHidden('{"later":true}'), []);
  assert.deepEqual(readHidden('["nope", 3]'), []);
});

test("readHidden: known rows once, in sidebar order", () => {
  assert.deepEqual(readHidden('["bots","later","bots","x"]'), ["later", "bots"]);
});

test("readHidden: an Inbox hidden by an older version drops out (its switch is the feature in Advanced)", () => {
  assert.deepEqual(readHidden('["inbox","todos"]'), ["todos"]);
});

test("setHidden: hide and show again", () => {
  const a = setHidden([], "bots", true);
  assert.deepEqual(a, ["bots"]);
  const b = setHidden(a, "later", true);
  assert.deepEqual(b, ["later", "bots"]);
  assert.deepEqual(setHidden(b, "later", true), ["later", "bots"]);
  assert.deepEqual(setHidden(b, "bots", false), ["later"]);
  assert.deepEqual(setHidden([], "todos", false), []);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { addPrs, hasPr, prQuery, prsIn, PRS_MAX } from "./prs.ts";

test("prsIn: PR links only, each once, lower case", () => {
  assert.deepEqual(prsIn("see https://github.com/Acme/App/pull/12 and https://github.com/acme/app/pull/12#issuecomment-1, https://github.com/acme/app/issues/3"), ["acme/app#12"]);
  assert.deepEqual(prsIn("see HTTPS://github.com/Acme/App/PULL/42"), ["acme/app#42"]);
  assert.deepEqual(prsIn("no links"), []);
});

test("addPrs: newest last, capped, null when unchanged", () => {
  assert.deepEqual(addPrs(undefined, ["a/b#1"]), ["a/b#1"]);
  assert.equal(addPrs(["a/b#1"], ["a/b#1"]), null);
  assert.deepEqual(addPrs(["a/b#1", "a/b#2"], ["a/b#1"]), ["a/b#2", "a/b#1"]);
  assert.equal(addPrs(["a/b#1"], []), null);
  const many = Array.from({ length: PRS_MAX + 3 }, (_, i) => `a/b#${i}`);
  assert.equal(addPrs([], many)?.length, PRS_MAX);
});

test("prQuery: number, #number, repo#n, owner/repo#n, link; other text is no PR", () => {
  assert.deepEqual(prQuery("123"), { num: 123 });
  assert.deepEqual(prQuery(" #45 "), { num: 45 });
  assert.deepEqual(prQuery("App#7"), { num: 7, name: "app" });
  assert.deepEqual(prQuery("Acme/App#7"), { num: 7, repo: "acme/app" });
  assert.deepEqual(prQuery("https://github.com/Acme/App/pull/7/files"), { num: 7, repo: "acme/app" });
  assert.equal(prQuery("fix login"), null);
  assert.equal(prQuery("#"), null);
});

test("hasPr: matches number alone, by repo name or full repo", () => {
  const prs = ["acme/app#7", "acme/web#12"];
  assert.ok(hasPr(prs, { num: 7 }));
  assert.ok(hasPr(prs, { num: 12, name: "web" }));
  assert.ok(!hasPr(prs, { num: 12, name: "app" }));
  assert.ok(hasPr(prs, { num: 7, repo: "acme/app" }));
  assert.ok(!hasPr(prs, { num: 7, repo: "other/app" }));
  assert.ok(!hasPr(undefined, { num: 7 }));
});

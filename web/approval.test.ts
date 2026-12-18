import assert from "node:assert/strict";
import { test } from "node:test";
import { clock } from "./approval.ts";

const AT = new Date(2026, 11, 11, 21, 30).getTime();

test("clock follows the UI language", async () => {
  const { setLang } = await import("./i18n.ts");
  assert.equal(clock(AT, AT), new Date(AT).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  setLang("de");
  try {
    assert.equal(clock(AT, AT), "21:30");
  } finally {
    setLang("en");
  }
});

test("clock names the day of a time that is not today (a request valid until tomorrow, one that ran out days ago)", () => {
  const now = new Date(2026, 11, 11, 15, 0).getTime();
  const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
  assert.equal(clock(at(11, 21), now), new Date(at(11, 21)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  assert.match(clock(at(12, 9), now), /^tomorrow /);
  assert.match(clock(at(15, 9), now), /^Tue /);
  assert.match(clock(at(8, 9), now), /Dec/);
});

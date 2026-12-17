import { test } from "node:test";
import assert from "node:assert/strict";
import { cloudPlanUrl } from "./loadplan.ts";

const h = (verdict: "collecting" | "ok" | "watch" | "upgrade", cloudUrl?: string) => ({ advice: { verdict, reasons: [], suggest: {} }, cloudUrl });

test("Change plan shows on Taskdesk Cloud with the upgrade verdict for the server itself", () => {
  assert.equal(cloudPlanUrl(h("upgrade", "https://app.taskdesk.dev"), false), "https://app.taskdesk.dev");
});

test("no Change plan: another verdict, the paired computer, no account page, not https, nothing loaded", () => {
  for (const v of ["collecting", "ok", "watch"] as const) assert.equal(cloudPlanUrl(h(v, "https://app.taskdesk.dev"), false), null);
  assert.equal(cloudPlanUrl(h("upgrade", "https://app.taskdesk.dev"), true), null);
  assert.equal(cloudPlanUrl(h("upgrade"), false), null);
  assert.equal(cloudPlanUrl(h("upgrade", "http://app.taskdesk.dev"), false), null);
  assert.equal(cloudPlanUrl(h("upgrade", "javascript:alert(1)"), false), null);
  assert.equal(cloudPlanUrl(null, false), null);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveScheduledSelection } from "./scheduledselection.ts";

test("pause and resume keep the selected task and job through both reorders", () => {
  // Two tasks can carry jobs with the same ID. The task ID is part of the row key.
  const a = "task-a:shared-job";
  const b = "task-b:shared-job";
  const selected = resolveScheduledSelection([a, b], { key: null, index: 0 });
  const paused = resolveScheduledSelection([b, a], selected);
  assert.deepEqual(paused, { key: a, index: 1 });
  assert.deepEqual(resolveScheduledSelection([a, b], paused), { key: a, index: 0 });
});

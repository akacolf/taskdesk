import test from "node:test";
import assert from "node:assert/strict";
import { countNotesByType, filterAndSortNotes } from "./memorylist.ts";
import type { MemoryHit, MemoryNoteMeta } from "./api.ts";

const makeNote = (over: Partial<MemoryNoteMeta> & { name: string }): MemoryNoteMeta => ({
  file: `${over.name}.md`,
  description: "",
  type: "user",
  updated: "2026-12-13",
  source: "person",
  project: null,
  mtimeMs: 1_000,
  bytes: 100,
  ...over,
});

const NOTES: MemoryNoteMeta[] = [
  makeNote({ name: "zeta", type: "user", description: "Role and timezone", mtimeMs: 3000, bytes: 120 }),
  makeNote({ name: "alpha", type: "feedback", description: "Always run tests", mtimeMs: 1000, bytes: 450 }),
  makeNote({ name: "beta", type: "project", description: "Release checklist", project: "~/app", mtimeMs: 2000, bytes: 250 }),
  makeNote({ name: "gamma", type: "reference", description: "Staging URL", mtimeMs: 4000, bytes: 80 }),
];

test("countNotesByType counts all and each type accurately", () => {
  const c = countNotesByType(NOTES);
  assert.deepEqual(c, { all: 4, user: 1, feedback: 1, project: 1, reference: 1 });
});

test("filterAndSortNotes filters by type and sorts by newest, name, or size", () => {
  assert.deepEqual(
    filterAndSortNotes(NOTES, { query: "", type: "all", sort: "newest" }).map((r) => r.note.name),
    ["gamma", "zeta", "beta", "alpha"],
  );
  assert.deepEqual(
    filterAndSortNotes(NOTES, { query: "", type: "all", sort: "name" }).map((r) => r.note.name),
    ["alpha", "beta", "gamma", "zeta"],
  );
  assert.deepEqual(
    filterAndSortNotes(NOTES, { query: "", type: "all", sort: "size" }).map((r) => r.note.name),
    ["alpha", "beta", "zeta", "gamma"],
  );
  assert.deepEqual(
    filterAndSortNotes(NOTES, { query: "", type: "project", sort: "newest" }).map((r) => r.note.name),
    ["beta"],
  );
});

test("filterAndSortNotes merges full-text bodyHits with metadata search and preserves excerpts", () => {
  const hits: MemoryHit[] = [
    { name: "alpha", description: "Always run tests", type: "feedback", updated: "2026-12-13", score: 4, excerpt: "Run pnpm typecheck before pushing" },
    { name: "gamma", description: "Staging URL", type: "reference", updated: "2026-12-13", score: 1, excerpt: "Uses typecheck in CI" },
  ];
  const rows = filterAndSortNotes(NOTES, { query: "typecheck", type: "all", sort: "newest", bodyHits: hits });
  assert.deepEqual(rows.map((r) => r.note.name), ["alpha", "gamma"]);
  assert.equal(rows[0].bodyMatch, true);
  assert.equal(rows[0].excerpt, "Run pnpm typecheck before pushing");

  // Type filter still narrows bodyHits
  const onlyRef = filterAndSortNotes(NOTES, { query: "typecheck", type: "reference", sort: "newest", bodyHits: hits });
  assert.deepEqual(onlyRef.map((r) => r.note.name), ["gamma"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  countProjectChats,
  filterAndSortProjectChats,
  formatProjectSummaryMarkdown,
  formatUsd,
  isArchivableDone,
  slugifyProject,
} from "./projectstats.ts";
import type { ProjectStats, SidebarProject, Task } from "./api.ts";

const makeTask = (over: Partial<Task> & { id: string }): Task =>
  ({
    title: over.id,
    prompt: "",
    cwd: "~/repo",
    model: "claude",
    status: "input",
    busy: false,
    pending: null,
    costUsd: 0,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...over,
  }) as Task;

const CHATS: Task[] = [
  makeTask({ id: "t-work", title: "Build pipeline", status: "working", busy: true, costUsd: 1.5, updatedAt: 4_000 }),
  makeTask({ id: "t-ask", title: "Auth refactor", status: "input", pending: "ask", asking: true, costUsd: 0.4, updatedAt: 5_000 }),
  makeTask({ id: "t-done", title: "Fix login bug", status: "input", pending: "done", brief: "Fixed OAuth callback", costUsd: 0.25, updatedAt: 3_000 }),
  makeTask({ id: "t-arch", title: "Old migration", status: "archived", pending: null, costUsd: 2.1, updatedAt: 1_000 }),
];

test("countProjectChats counts every filter bucket accurately", () => {
  assert.deepEqual(countProjectChats(CHATS), {
    all: 4,
    needs: 2,
    working: 1,
    done: 1,
    archived: 1,
  });
  assert.equal(isArchivableDone(CHATS[2]), true);
  assert.equal(isArchivableDone(CHATS[1]), false);
});

test("filterAndSortProjectChats filters by status, searches text, and sorts by recent/status/cost/title", () => {
  assert.deepEqual(
    filterAndSortProjectChats(CHATS, { query: "", filter: "all", sort: "recent" }).map((t) => t.id),
    ["t-ask", "t-work", "t-done", "t-arch"],
  );
  assert.deepEqual(
    filterAndSortProjectChats(CHATS, { query: "", filter: "all", sort: "cost" }).map((t) => t.id),
    ["t-arch", "t-work", "t-ask", "t-done"],
  );
  assert.deepEqual(
    filterAndSortProjectChats(CHATS, { query: "", filter: "all", sort: "title" }).map((t) => t.id),
    ["t-ask", "t-work", "t-done", "t-arch"],
  );
  assert.deepEqual(
    filterAndSortProjectChats(CHATS, { query: "", filter: "done", sort: "recent" }).map((t) => t.id),
    ["t-done"],
  );
  assert.deepEqual(
    filterAndSortProjectChats(CHATS, { query: "oauth", filter: "all", sort: "recent" }).map((t) => t.id),
    ["t-done"],
  );
});

test("formatProjectSummaryMarkdown renders project metadata, stats, and chats", () => {
  const project: SidebarProject = { id: "p1", name: "Core API", cwd: "~/core-api", instructions: "Keep responses fast." };
  const stats: ProjectStats = { total: 4, active: 3, working: 1, needsYou: 2, done: 1, archived: 1, costUsd: 4.25, lastActivityAt: 5_000 };
  const md = formatProjectSummaryMarkdown(project, CHATS, stats, Date.UTC(2026, 11, 13));
  assert.match(md, /^# Core API/m);
  assert.match(md, /Exported 2026-12-13/);
  assert.match(md, /\*\*Folder:\*\* `~\/core-api`/);
  assert.match(md, /\*\*Total spend:\*\* \$4\.25/);
  assert.match(md, /## Project instructions/);
  assert.match(md, /## Active chats \(3\)/);
  assert.match(md, /## Archived chats \(1\)/);
  assert.match(md, /Fixed OAuth callback/);
  assert.equal(slugifyProject("Core API / v2!"), "core-api-v2");
  assert.equal(formatUsd(0.002), "<$0.01");
});

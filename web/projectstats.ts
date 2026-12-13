// Pure dashboard helpers for a Project page (web/ProjectPage.tsx): status counts, search/filter/sort,
// archivable-done detection, and Markdown summary report generation.
import type { ProjectStats, SidebarProject, Task } from "./api.ts";
import { needsYou } from "./view.ts";

export type ProjectChatFilter = "all" | "needs" | "working" | "done" | "archived";
export type ProjectChatSort = "recent" | "status" | "cost" | "title";

/** Whether a chat is finished and eligible for one-click "Archive done" cleanup. */
export function isArchivableDone(t: Pick<Task, "status" | "busy" | "pending" | "asking" | "bot">): boolean {
  return t.status !== "archived" && !t.busy && !t.asking && t.pending === "done" && !t.bot;
}

/** Count chats in each filter bucket for the segmented filter strip. */
export function countProjectChats(chats: Task[]): Record<ProjectChatFilter, number> {
  const c: Record<ProjectChatFilter, number> = { all: chats.length, needs: 0, working: 0, done: 0, archived: 0 };
  for (const t of chats) {
    if (t.status === "archived") {
      c.archived++;
      continue;
    }
    if (t.busy) c.working++;
    if (needsYou(t)) c.needs++;
    if (isArchivableDone(t)) c.done++;
  }
  return c;
}

function statusRank(t: Task): number {
  if (t.status === "archived") return 4;
  if (needsYou(t)) return 0;
  if (t.busy) return 1;
  if (isArchivableDone(t)) return 2;
  return 3;
}

/** Filter chats by search query and status tab, then sort by the selected order. */
export function filterAndSortProjectChats(
  chats: Task[],
  opts: { query: string; filter: ProjectChatFilter; sort: ProjectChatSort },
): Task[] {
  const words = opts.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out = chats.filter((t) => {
    if (opts.filter === "archived" && t.status !== "archived") return false;
    if (opts.filter === "working" && (t.status === "archived" || !t.busy)) return false;
    if (opts.filter === "needs" && (t.status === "archived" || !needsYou(t))) return false;
    if (opts.filter === "done" && !isArchivableDone(t)) return false;
    if (!words.length) return true;
    const hay = `${t.bot?.name ?? ""} ${t.title} ${t.brief ?? ""} ${t.cwd ?? ""} ${t.now?.text ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  out.sort((a, b) => {
    if (opts.sort === "status") {
      const d = statusRank(a) - statusRank(b);
      if (d !== 0) return d;
      return b.updatedAt - a.updatedAt;
    }
    if (opts.sort === "cost") {
      const d = (b.costUsd ?? 0) - (a.costUsd ?? 0);
      if (d !== 0) return d;
      return b.updatedAt - a.updatedAt;
    }
    if (opts.sort === "title") {
      const an = (a.bot?.name?.trim() || a.title).toLowerCase();
      const bn = (b.bot?.name?.trim() || b.title).toLowerCase();
      return an.localeCompare(bn) || b.updatedAt - a.updatedAt;
    }
    return b.updatedAt - a.updatedAt;
  });
  return out;
}

/** Format a USD spend value cleanly for project tiles and reports. */
export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.01) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

/** Safe filename slug for a project's Markdown summary export. */
export function slugifyProject(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || "project";
}

function chatStateLabel(t: Task): string {
  if (t.status === "archived") return "Archived";
  if (t.busy) return "Working";
  if (isArchivableDone(t)) return "Done";
  if (needsYou(t)) return "Needs you";
  return "Active";
}

/** Render a shareable Markdown summary report for a project and its chats. */
export function formatProjectSummaryMarkdown(
  project: SidebarProject,
  chats: Task[],
  stats: ProjectStats,
  now = Date.now(),
): string {
  const date = new Date(now).toISOString().slice(0, 10);
  const lines: string[] = [`# ${project.name}`, "", `Exported ${date}`, ""];
  if (project.cwd) lines.push(`- **Folder:** \`${project.cwd}\``);
  lines.push(
    `- **Chats:** ${stats.active} active (${stats.working} working, ${stats.needsYou} needs you, ${stats.done} done) · ${stats.archived} archived`,
    `- **Total spend:** ${formatUsd(stats.costUsd)}`,
    "",
  );
  if (project.instructions?.trim()) {
    lines.push("## Project instructions", "", project.instructions.trim(), "");
  }
  const active = chats.filter((c) => c.status !== "archived").sort((a, b) => b.updatedAt - a.updatedAt);
  const archived = chats.filter((c) => c.status === "archived").sort((a, b) => b.updatedAt - a.updatedAt);

  const renderList = (title: string, list: Task[]) => {
    lines.push(`## ${title} (${list.length})`, "");
    if (!list.length) {
      lines.push("_None._", "");
      return;
    }
    for (const c of list) {
      const label = (c.bot?.name?.trim() || c.title).replace(/\s+/g, " ").trim();
      const updated = new Date(c.updatedAt).toISOString().slice(0, 10);
      const cost = c.costUsd ? ` · ${formatUsd(c.costUsd)}` : "";
      lines.push(`- **${label}** — ${chatStateLabel(c)} · ${updated}${cost}`);
      if (c.brief?.trim()) {
        lines.push(`  ${c.brief.replace(/\s+/g, " ").trim()}`);
      }
    }
    lines.push("");
  };

  renderList("Active chats", active);
  if (archived.length) renderList("Archived chats", archived);
  return `${lines.join("\n").trimEnd()}\n`;
}

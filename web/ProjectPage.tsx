// A project's page (#/projects/<id>, web/route.ts): health summary, search/filter/sort over its chats (active and
// archived), bulk archive-done with Undo, Markdown summary export, its default working folder, shared instructions and
// text files. Keys: C new task in the project (App), / search, J/K move, ↵ opens, S settings, A archive done, E export.
// The phone apps have the same page (ios/Taskdesk/ProjectView.swift, Android ui/ProjectScreen.kt) with the rules of
// web/projects.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectAppearance, type ProjectFile, type ProjectStats, type Sidebar, type SidebarProject, type Task } from "./api.ts";
import { I, RowMark } from "./icons.tsx";
import { serverText, useT } from "./i18n.ts";
import { ago } from "./md.tsx";
import { Page } from "./Page.tsx";
import { projectChatSplit } from "./projects.ts";
import { countProjectChats, filterAndSortProjectChats, formatProjectSummaryMarkdown, formatUsd, slugifyProject, type ProjectChatFilter, type ProjectChatSort } from "./projectstats.ts";
import { rowMark, rowMarkLabel } from "./rowstatus.ts";
import { ProjectSettings } from "./SideSort.tsx";
import { isTyping } from "./typing.ts";
import { record } from "./undo.ts";
import { Badge, Button, Empty, IconButton, Segmented, Select } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { needsYou, viewOf } from "./view.ts";

/** ⌘K commands on the project page. */
export const PROJECT_SETTINGS = "taskdesk:project-settings";
export const PROJECT_ARCHIVE_DONE = "taskdesk:project-archive-done";
export const PROJECT_EXPORT = "taskdesk:project-export";

type Props = {
  project?: SidebarProject;
  membership: Sidebar["taskProjects"];
  liveTasks: Task[];
  onBack: () => void;
  onNew: () => void;
  onOpen: (task: Task) => void;
  onSave: (cwd: string, instructions: string, appearance: ProjectAppearance) => void;
  flash?: (text: string) => void;
};

export function ProjectPage({ project, membership, liveTasks, onBack, onNew, onOpen, onSave, flash }: Props) {
  const tr = useT();
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState<Task[] | null>(null);
  const [serverStats, setServerStats] = useState<ProjectStats | null>(null);
  const [error, setError] = useState(false);
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ProjectChatFilter>("all");
  const [sort, setSort] = useState<ProjectChatSort>("recent");
  const [archiving, setArchiving] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const id = project?.id;
  // The server's answer has the archived chats too (the live list has none). Loaded again when the project's chats
  // change (membership, a new or archived chat), not on every update of any task.
  const memberKey = useMemo(
    () => liveTasks.filter((t) => membership[t.id] === id).map((t) => `${t.id}:${t.status}:${t.pending ?? ""}:${t.busy ? 1 : 0}`).sort().join(","),
    [liveTasks, membership, id],
  );
  const reloadProject = useCallback(() => {
    if (!id) return;
    let active = true;
    void Promise.all([api.projectTasks(id), api.projectStats(id).catch(() => null)]).then(
      ([tasks, stats]) => {
        if (!active) return;
        setLoaded(tasks);
        if (stats) setServerStats(stats);
        setError(false);
      },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [id]);

  useEffect(() => reloadProject(), [reloadProject, memberKey]);

  // Live rows win over the loaded ones (titles and states move on while the page is open).
  const allChats = useMemo(() => {
    const live = new Map(liveTasks.map((t) => [t.id, t]));
    return (loaded ?? []).filter((t) => membership[t.id] === id).map((t) => live.get(t.id) ?? t);
  }, [loaded, liveTasks, membership, id]);

  const counts = useMemo(() => countProjectChats(allChats), [allChats]);
  const liveStats = useMemo<ProjectStats>(() => {
    const costFromChats = allChats.reduce((s, t) => s + (typeof t.costUsd === "number" ? t.costUsd : 0), 0);
    const lastAt = allChats.reduce<number | null>((m, t) => (m === null || t.updatedAt > m ? t.updatedAt : m), null);
    return {
      total: allChats.length,
      active: counts.all - counts.archived,
      working: counts.working,
      needsYou: counts.needs,
      done: counts.done,
      archived: counts.archived,
      costUsd: serverStats && serverStats.costUsd > costFromChats ? serverStats.costUsd : Math.round(costFromChats * 10_000) / 10_000,
      lastActivityAt: lastAt ?? serverStats?.lastActivityAt ?? null,
    };
  }, [allChats, counts, serverStats]);

  const isFiltered = Boolean(q.trim() || filter !== "all" || sort !== "recent");
  const { active, archived } = useMemo(() => {
    if (!isFiltered) return projectChatSplit(allChats);
    const filtered = filterAndSortProjectChats(allChats, { query: q, filter, sort });
    return {
      active: filtered.filter((c) => c.status !== "archived"),
      archived: filtered.filter((c) => c.status === "archived"),
    };
  }, [allChats, isFiltered, q, filter, sort]);
  const rows = useMemo(() => [...active, ...archived], [active, archived]);
  const cur = rows[Math.min(sel, Math.max(0, rows.length - 1))];

  const archiveDone = useCallback(() => {
    if (!id || archiving || liveStats.done === 0) return;
    setArchiving(true);
    void api
      .archiveProjectDone(id)
      .then((res) => {
        const n = res.archived.length;
        if (!n) {
          flash?.(tr("No finished chats to archive."));
          return;
        }
        record(
          n === 1 ? tr("Archived 1 finished chat") : tr("Archived {n} finished chats", { n }),
          () => void Promise.all(res.archived.map((t) => api.restore(t.id, { status: t.status, pending: t.pending }))).then(() => reloadProject()),
        );
        flash?.(n === 1 ? tr("Archived 1 finished chat.") : tr("Archived {n} finished chats.", { n }));
        reloadProject();
      })
      .catch((e: Error) => flash?.(e.message))
      .finally(() => setArchiving(false));
  }, [id, archiving, liveStats.done, flash, tr, reloadProject]);

  const exportSummary = useCallback(() => {
    if (!project) return;
    const md = formatProjectSummaryMarkdown(project, allChats, liveStats);
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `${slugifyProject(project.name)}-summary-${stamp}.md`;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    flash?.(tr("Exported summary to {file}.", { file: filename }));
  }, [project, allChats, liveStats, flash, tr]);

  const ref = useRef({ rows, cur, editing, onOpen, archiveDone, exportSummary });
  ref.current = { rows, cur, editing, onOpen, archiveDone, exportSummary };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const r = ref.current;
      if (r.editing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented || isTyping(e)) return;
      if (document.querySelector(".scrim, .palette")) return;
      const k = e.key.toLowerCase();
      const go = (f: () => void) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        f();
      };
      if (e.key === "/" && project) go(() => searchRef.current?.focus());
      else if (k === "s" && project) go(() => setEditing(true));
      else if (k === "a" && project) go(() => r.archiveDone());
      else if (k === "e" && project) go(() => r.exportSummary());
      else if (!r.rows.length) return;
      else if (k === "j" || e.key === "ArrowDown") go(() => setSel((i) => Math.min(r.rows.length - 1, i + 1)));
      else if (k === "k" || e.key === "ArrowUp") go(() => setSel((i) => Math.max(0, i - 1)));
      else if (e.key === "Enter" && r.cur && !(document.activeElement instanceof HTMLButtonElement)) go(() => r.onOpen(r.cur!));
    };
    const onSettings = () => setEditing(true);
    const onArchiveDone = () => ref.current.archiveDone();
    const onExport = () => ref.current.exportSummary();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(PROJECT_SETTINGS, onSettings);
    window.addEventListener(PROJECT_ARCHIVE_DONE, onArchiveDone);
    window.addEventListener(PROJECT_EXPORT, onExport);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(PROJECT_SETTINGS, onSettings);
      window.removeEventListener(PROJECT_ARCHIVE_DONE, onArchiveDone);
      window.removeEventListener(PROJECT_EXPORT, onExport);
    };
  }, [project]);

  const row = (t: Task) => {
    const mark = rowMark(t, viewOf(t, Date.now()), needsYou(t));
    const i = rows.indexOf(t);
    return (
      <div key={t.id} role="listitem" className={`tp-row${cur?.id === t.id ? " sel" : ""}`} onMouseDown={() => setSel(i)}>
        <button /* design-lint: allow the list row of the shared task pages (tp-row, TaskPages.tsx) */ type="button" className="tp-main" onClick={() => onOpen(t)} data-tip={tr("Open its task · ↵")}>
          <RowMark mark={mark} label={rowMarkLabel(t, mark)} />
          <span className="tp-text">
            <span className="tp-title">{t.bot?.name?.trim() || serverText(t.title)}</span>
            <span className="tp-meta">
              {needsYou(t) && t.status !== "archived" ? <Badge tone="now" size="sm">{tr("Needs you")}</Badge> : null}
              {t.costUsd > 0 ? <span>{formatUsd(t.costUsd)}</span> : null}
              <span>{ago(t.updatedAt)}</span>
            </span>
          </span>
        </button>
      </div>
    );
  };

  return (
    <Page title={project?.name ?? tr("Project")} onBack={onBack} className="tp-pg project-page">
      {project ? (
        <>
          <div className="project-page-actions">
            <Button variant="primary" size="sm" onClick={onNew} tip={tr("New task in {project}", { project: project.name }) + " · C"}>
              <I.plus />
              <span>{tr("New task")}</span>
            </Button>
            <Button size="sm" onClick={() => setEditing(true)} tip={tr("Folder, instructions, icon and color") + " · S"}>
              <I.gear />
              <span>{tr("Project settings")}</span>
            </Button>
            {liveStats.done > 0 && (
              <Button size="sm" busy={archiving} disabled={archiving} onClick={archiveDone} tip={tr("Archive all finished chats in this project · A")}>
                <I.archive />
                <span>{tr("Archive done ({n})", { n: liveStats.done })}</span>
              </Button>
            )}
            <Button size="sm" onClick={exportSummary} tip={tr("Download a Markdown summary of this project · E")}>
              <I.download />
              <span>{tr("Export summary")}</span>
            </Button>
          </div>
          {allChats.length > 0 && (
            <div className="project-stats" role="region" aria-label={tr("Project health")}>
              <div className="project-stat">
                <span className="project-stat-label">{tr("Active")}</span>
                <span className="project-stat-value">{liveStats.active}</span>
              </div>
              <div className="project-stat">
                <span className="project-stat-label">{tr("Working")}</span>
                <span className="project-stat-value">{liveStats.working}</span>
              </div>
              <div className="project-stat">
                <span className="project-stat-label">{tr("Needs you")}</span>
                <span className={`project-stat-value${liveStats.needsYou > 0 ? " is-now" : ""}`}>{liveStats.needsYou}</span>
              </div>
              <div className="project-stat">
                <span className="project-stat-label">{tr("Archived")}</span>
                <span className="project-stat-value">{liveStats.archived}</span>
              </div>
              <div className="project-stat">
                <span className="project-stat-label">{tr("Total spend")}</span>
                <span className="project-stat-value mono">{formatUsd(liveStats.costUsd)}</span>
              </div>
            </div>
          )}
          {project.cwd && <p className="project-page-folder"><I.folder />{project.cwd}</p>}
          {project.instructions && (
            <section>
              <h2>{tr("Project instructions")}</h2>
              <p className="project-page-instructions">{project.instructions}</p>
            </section>
          )}
          {allChats.length > 0 && (
            <div className="project-toolbar">
              <Input
                ref={searchRef}
                className="set-input project-search-input"
                placeholder={tr("Filter chats  /")}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())}
                aria-label={tr("Filter chats")}
                spellCheck={false}
              />
              <Segmented
                tabs
                className="project-filter-seg"
                label={tr("Filter by status")}
                value={filter}
                onChange={(v) => setFilter(v as ProjectChatFilter)}
                options={[
                  { value: "all", label: tr("All"), count: counts.all },
                  { value: "needs", label: tr("Needs you"), count: counts.needs },
                  { value: "working", label: tr("Working"), count: counts.working },
                  { value: "done", label: tr("Done"), count: counts.done },
                  { value: "archived", label: tr("Archived"), count: counts.archived },
                ]}
              />
              <Select
                className="project-sort"
                ariaLabel={tr("Sort chats")}
                value={sort}
                onChange={(v) => setSort(v as ProjectChatSort)}
                options={[
                  { value: "recent", label: tr("Recent") },
                  { value: "status", label: tr("Status") },
                  { value: "cost", label: tr("Highest spend") },
                  { value: "title", label: tr("Name A–Z") },
                ]}
              />
            </div>
          )}
          {error && <p role="alert">{tr("Could not load project chats.")}</p>}
          {filter !== "archived" && (
            <section>
              <h2>{isFiltered ? tr("Chats · {n}", { n: active.length }) : tr("Chats")}</h2>
              {active.length ? <div className="tp-list" role="list">{active.map(row)}</div>
                : loaded && <Empty>{allChats.length ? tr("No active chats match.") : tr("No chats in this project yet.")}</Empty>}
            </section>
          )}
          {archived.length > 0 && (
            <section>
              <h2>{isFiltered ? tr("Archived · {n}", { n: archived.length }) : tr("Archived")}</h2>
              <div className="tp-list" role="list">{archived.map(row)}</div>
            </section>
          )}
          {filter === "archived" && archived.length === 0 && loaded && (
            <section>
              <h2>{tr("Archived")}</h2>
              <Empty>{tr("No archived chats match.")}</Empty>
            </section>
          )}
          <ProjectFiles id={project.id} />
          {editing && <ProjectSettings project={project} onClose={() => setEditing(false)} onSave={(cwd, instructions, appearance) => { onSave(cwd, instructions, appearance); setEditing(false); }} />}
        </>
      ) : <Empty>{tr("This project is unavailable.")}</Empty>}
    </Page>
  );
}

function ProjectFiles({ id }: { id: string }) {
  const tr = useT();
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    void api.projectFiles(id).then(
      (list) => { if (active) setFiles(list); },
      () => { if (active) setError(tr("Could not load project files.")); },
    );
    return () => { active = false; };
  }, [id, tr]);

  async function change(update: () => Promise<ProjectFile[]>) {
    setBusy(true);
    setError("");
    try {
      setFiles(await update());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>{tr("Project files")}</h2>
      <ul className="project-page-files">
        {files.map((file) => (
          <li key={file.id}>
            <I.clip />
            <span>{file.name}</span>
            <IconButton size="sm" label={tr("Remove project file {name}", { name: file.name })} disabled={busy}
              onClick={() => void change(() => api.changeProjectFiles(id, { remove: file.id }))}>
              <I.close />
            </IconButton>
          </li>
        ))}
      </ul>
      <input ref={picker} type="file" hidden accept="text/*,.md,.json,.csv,.yaml,.yml" onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (!file) return;
        if (file.size > 24_000) {
          setError(tr("Choose a non-empty text file under 24 KB."));
          return;
        }
        void change(async () => api.changeProjectFiles(id, { name: file.name, text: await file.text() }));
      }} />
      <div>
        <Button size="sm" disabled={busy || files.length >= 10} onClick={() => picker.current?.click()} tip={tr("Text the project's chats can read, up to 10 files")}>
          <I.plus />
          <span>{tr("Add a text file (up to 24 KB)")}</span>
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

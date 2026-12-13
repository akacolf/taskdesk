// Later and Scheduled have pages of their own (#/later, G R; #/scheduled, G F; the old #/workflows still works), like
// To-dos and All Bots: the sidebar keeps one row with the count that opens the page in the main column. A row opens
// its task; Later's rows can bring a task back now, Scheduled's rows run, pause, edit or delete one schedule. The phone
// keeps them as segments of its Tasks list.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, type JobHistoryResponse, type Task, type WorkflowJob } from "./api.ts";
import { Page } from "./Page.tsx";
import { I, RowMark } from "./icons.tsx";
import { serverText, useT, whenAt } from "./i18n.ts";
import { ago } from "./md.tsx";
import { PickPopover, RepeatPicker } from "./Repeat.tsx";
import { cronWords, fromCron, toCron, type Tr } from "./repeat.ts";
import { rowMark, rowMarkLabel } from "./rowstatus.ts";
import { needsYou, needsYouShown, viewOf } from "./view.ts";
import { isTyping } from "./typing.ts";
import { undoable } from "./undo.ts";
import { Badge, Button, Dot, Empty, IconButton } from "./ui.tsx";

/** A short name for a job: its title, else its prompt up to the first "run." or sentence end (like the panel's). */
export function jobName(j: WorkflowJob) {
  if (j.title?.trim()) return j.title.trim();
  const t = j.prompt.trim().split(/\s+run\b|(?<=[.!?])\s/)[0] ?? j.prompt;
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

type Common = {
  now: number;
  /** The second line's place: a Bot's name, "Incognito" or the folder. */
  where: (t: Task) => string;
  /** The owner's name when the task is someone else's (multiplayer), else null. */
  owner: (t: Task) => string | null;
  onOpen: (t: Task) => void;
  onBack: () => void;
};

function Row({ t, now, where, owner, onOpen, pill, meta, when, action }: Omit<Common, "onBack"> & { t: Task; pill?: ReactNode; meta?: ReactNode; when: ReactNode; action?: ReactNode }) {
  const who = owner(t);
  return (
    <div className="tp-row">
      <button type="button" className="tp-main" onClick={() => onOpen(t)}>
        <RowMark mark={rowMark(t, viewOf(t, now), needsYou(t))} label={rowMarkLabel(t, rowMark(t, viewOf(t, now), needsYou(t)))} />
        <span className="tp-text">
          <span className="tp-title">{t.bot?.name?.trim() || serverText(t.title)}</span>
          <span className="tp-meta">
            {pill}
            {who && <span>{who}</span>}
            <span className="tp-where">{where(t)}</span>
            {meta}
          </span>
        </span>
        <span className="tp-when">{when}</span>
      </button>
      {action}
    </div>
  );
}

export function LaterPage({ tasks, onBackNow, ...c }: Common & { tasks: Task[]; onBackNow: (t: Task) => void }) {
  // Soonest back first.
  const tr = useT();
  const rows = [...tasks].sort((a, b) => (a.remindAt ?? Infinity) - (b.remindAt ?? Infinity));
  return (
    <Page title={tr("Later")} lede={tr("Tasks you put away until a time. Each one comes back to Needs you by itself.")} onBack={c.onBack} back={false} className="tp-pg">
      {rows.length === 0 ? (
        <Empty>{tr("Nothing for later. Press H on a task to hide it until a time.")}</Empty>
      ) : (
        <div className="tp-list">
          {rows.map((t) => (
            <Row
              key={t.id}
              t={t}
              {...c}
              when={t.remindAt ? tr("back {when}", { when: whenAt(t.remindAt, c.now) }) : ""}
              action={
                <Button className="tp-act" onClick={() => onBackNow(t)} tip={tr("Bring it back to Needs you now")}>
                  {tr("Back now")}
                </Button>
              }
            />
          ))}
        </div>
      )}
    </Page>
  );
}

/** Event from ⌘K to the Scheduled page: an action on its selected row. */
export const SCHEDULED_ACT = "taskdesk:scheduled-act";
export type ScheduledAct = "run" | "pause" | "edit" | "delete" | "history";

function formatDuration(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

type JobRow = { t: Task; j: WorkflowJob };

/** How the last run ended, in a few words. */
const lastWords = (j: WorkflowJob, tr: Tr) => {
  const since = (ms: number) => (ago(ms) === tr("now") ? tr("just now") : tr("{t} ago", { t: ago(ms) }));
  if (j.last) {
    const how = j.last.end === "failed" ? tr("failed") : j.last.end === "quiet" ? tr("nothing new") : tr("reported");
    const text = j.last.text?.trim();
    return `${since(j.last.at)} · ${text ? (text.length > 90 ? `${text.slice(0, 87)}…` : text) : how}`;
  }
  return j.lastRunAt ? since(j.lastRunAt) : tr("not run yet");
};

/**
 * Scheduled (#/scheduled, the old #/workflows; G F, ⌘5): every scheduled job of every task, one row each, with its
 * schedule in plain words, the next and the last run and how it ended, and Run now (R), Pause/Resume (P), Edit
 * schedule (S) and Delete (⌫, twice). J/K or ↓/↑ pick a row, ↵ opens its task. The actions are the app's own calls
 * (web/api.ts: runJob, pauseJob, resumeJob, cronJob, unscheduleJob), so agents have them through `api` too.
 */
export function ScheduledPage({ tasks, flash, onNew, ...c }: Common & { tasks: Task[]; flash: (m: string) => void; onNew: () => void }) {
  const tr = useT();
  // Running also between its own turns (the orchestrator deciding after a run), never shown as idle meanwhile.
  const running = (t: Task) => t.busy || (t.status === "working" && !needsYou(t));
  const rank = (t: Task, j: WorkflowJob) => (running(t) ? 0 : needsYou(t) ? 1 : j.paused ? 3 : 2);
  const rows: JobRow[] = tasks
    .flatMap((t) => (t.workflow?.jobs ?? []).map((j) => ({ t, j })))
    .sort((a, b) => rank(a.t, a.j) - rank(b.t, b.j) || a.j.nextRunAt - b.j.nextRunAt);
  const [sel, setSel] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [historyData, setHistoryData] = useState<JobHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const key = (r: JobRow) => `${r.t.id}:${r.j.id}`;
  const cur = rows[Math.min(sel, rows.length - 1)];
  const fail = (e: unknown) => flash((e as Error).message);
  const toggleHistory = (r: JobRow) => {
    const k = key(r);
    if (historyKey === k) {
      setHistoryKey(null);
      setHistoryData(null);
      return;
    }
    setHistoryKey(k);
    setHistoryData(null);
    setHistoryLoading(true);
    void api
      .jobHistory(r.t.id, r.j.id, 5)
      .then((res) => setHistoryData(res))
      .catch(fail)
      .finally(() => setHistoryLoading(false));
  };
  const act = (r: JobRow | undefined, a: ScheduledAct) => {
    if (!r) return;
    const name = jobName(r.j);
    if (a === "run") void api.runJob(r.t.id, r.j.id).then(() => flash(tr("Started: {name}", { name })), fail);
    else if (a === "pause")
      void (r.j.paused ? api.resumeJob(r.t.id, r.j.id) : api.pauseJob(r.t.id, r.j.id)).then(() => flash(tr(r.j.paused ? "Resumed: {name}" : "Paused: {name}", { name })), fail);
    else if (a === "edit") setEditing(key(r));
    else if (a === "history") toggleHistory(r);
    else if (confirm !== key(r)) setConfirm(key(r));
    else {
      setConfirm(null);
      void api.unscheduleJob(r.t.id, r.j.id).then(() => flash(tr("Deleted: {name}", { name })), fail);
    }
  };
  const ref = useRef({ rows, cur, act, editing, open: c.onOpen });
  ref.current = { rows, cur, act, editing, open: c.onOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const r = ref.current;
      if (r.editing || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !r.rows.length) return;
      if (isTyping(e)) return;
      if (document.querySelector(".scrim, .palette")) return;
      const k = e.key.toLowerCase();
      const go = (f: () => void) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        f();
      };
      if (k === "j" || e.key === "ArrowDown") go(() => setSel((i) => Math.min(r.rows.length - 1, i + 1)));
      else if (k === "k" || e.key === "ArrowUp") go(() => setSel((i) => Math.max(0, i - 1)));
      else if (e.key === "Enter" && r.cur && !(document.activeElement instanceof HTMLButtonElement)) go(() => r.open(r.cur!.t));
      else if (e.shiftKey) return;
      else if (k === "r") go(() => r.act(r.cur, "run"));
      else if (k === "p") go(() => r.act(r.cur, "pause"));
      else if (k === "s") go(() => r.act(r.cur, "edit"));
      else if (k === "h") go(() => r.act(r.cur, "history"));
      else if (e.key === "Backspace" || e.key === "Delete") go(() => r.act(r.cur, "delete"));
    };
    const onAct = (e: Event) => ref.current.act(ref.current.cur, (e as CustomEvent<ScheduledAct>).detail);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(SCHEDULED_ACT, onAct);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(SCHEDULED_ACT, onAct);
    };
  }, []);
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(null), 4000);
    return () => clearTimeout(t);
  }, [confirm]);
  return (
    <Page title={tr("Scheduled")} lede={tr("Tasks that run again on a schedule. Each row is one schedule.")} onBack={c.onBack} back={false} className="tp-pg sch-pg">
      <div className="sch-top">
        <Button variant="primary" size="sm" onClick={onNew} tip={tr("A new task with Repeat on · ⇧⌘E on New task")}>
          <I.plus />
          <span>{tr("New scheduled task")}</span>
        </Button>
      </div>
      {rows.length === 0 ? (
        <Empty>{tr("Nothing scheduled. Start a task with Repeat on, or ask a task to do something again and again.")}</Empty>
      ) : (
        <div className="tp-list" role="list">
          {rows.map((r, i) => {
            const { t, j } = r;
            const k = key(r);
            const on = !!cur && key(cur) === k;
            const name = jobName(j);
            const taskName = t.bot?.name?.trim() || serverText(t.title);
            const who = c.owner(t);
            return (
              <div key={k} role="listitem">
              <div className={`tp-row sch-row${on ? " sel" : ""}${j.paused ? " paused" : ""}`} onMouseDown={() => setSel(i)}>
                <button type="button" className="tp-main" onClick={() => c.onOpen(t)} data-tip={tr("Open its task · ↵")}>
                  <RowMark mark={rowMark(t, viewOf(t, c.now), needsYou(t))} label={rowMarkLabel(t, rowMark(t, viewOf(t, c.now), needsYou(t)))} />
                  <span className="tp-text">
                    <span className="tp-title">{name}</span>
                    <span className="tp-meta">
                      {running(t) ? <Badge tone="ok" size="sm">{tr("Running")}</Badge> : needsYouShown(t) ? <Badge tone="now" size="sm">{tr("Needs you")}</Badge> : j.paused ? <Badge tone="bad" size="sm">{tr("Paused")}</Badge> : null}
                      <span className="sch-when">{cronWords(j.cron, tr)}</span>
                      {taskName !== name && <span className="tp-where">{taskName}</span>}
                      {who && <span>{who}</span>}
                      <span className="tp-where">{c.where(t)}</span>
                    </span>
                    <span className="sch-runs">
                      <span>
                        {tr("Next")}: {j.paused ? tr("paused") : whenAt(j.nextRunAt, c.now)}
                      </span>
                      <span className={j.last?.end === "failed" ? "bad" : ""}>
                        {tr("Last")}: {lastWords(j, tr)}
                      </span>
                    </span>
                  </span>
                </button>
                <span className="sch-acts">
                  <IconButton size="sm" onClick={() => act(r, "history")} tip={tr("Run history & upcoming runs · H")} label={tr("Run history")}>
                    <I.clock />
                  </IconButton>
                  <IconButton size="sm" onClick={() => act(r, "run")} tip={tr("Run now · R")} label={tr("Run now")}>
                    <I.play />
                  </IconButton>
                  <IconButton size="sm" onClick={() => act(r, "pause")} tip={j.paused ? tr("Resume · P") : tr("Pause · P")} label={j.paused ? tr("Resume") : tr("Pause")}>
                    {j.paused ? <I.repeat /> : <I.pause />}
                  </IconButton>
                  <PickPopover
                    open={editing === k}
                    onOpenChange={(o) => (o ? act(r, "edit") : setEditing(null))}
                    align="end"
                    label={tr("Edit schedule")}
                    trigger={
                      <IconButton size="sm" tip={tr("Edit schedule · S")} label={tr("Edit schedule")}>
                        <I.pencil />
                      </IconButton>
                    }
                  >
                    <RepeatPicker
                      edit
                      value={fromCron(j.cron)}
                      onClose={() => setEditing(null)}
                      onDone={(rp) => {
                        setEditing(null);
                        const cron = toCron(rp);
                        if (cron && cron !== j.cron) void undoable(tr("Changed the schedule of {name}", { name }), () => api.cronJob(t.id, j.id, cron), () => api.cronJob(t.id, j.id, j.cron, j.tz ?? null)).then(() => flash(tr("{name}: {when}", { name, when: cronWords(cron, tr) })), fail);
                      }}
                    />
                  </PickPopover>
                  <IconButton size="sm" className={confirm === k ? "sch-confirm" : undefined} onClick={() => act(r, "delete")} tip={confirm === k ? tr("Click again to delete · ⌫") : tr("Delete this schedule · ⌫")} label={tr("Delete")}>
                    {confirm === k ? <span className="sch-confirm-text">{tr("Delete?")}</span> : <I.trash />}
                  </IconButton>
                </span>
              </div>
              {historyKey === k && (
                <div className="px-4 py-3 border-t border-border bg-muted/30 flex flex-col gap-3 text-xs">
                  {historyLoading && !historyData ? (
                    <span className="text-muted-foreground">{tr("Loading run history…")}</span>
                  ) : historyData ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">{tr("Recent runs")}</span>
                          {historyData.history.slice(0, 12).map((run, idx) => (
                            <Dot
                              key={`${run.at}-${idx}`}
                              tone={run.end === "failed" ? "bad" : run.end === "report" ? "ok" : "muted"}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                          {historyData.stats.successRate !== null && (
                            <Badge tone={historyData.stats.successRate >= 80 ? "ok" : "warn"} size="sm">
                              {tr("{n}% success", { n: historyData.stats.successRate })}
                            </Badge>
                          )}
                          {formatDuration(historyData.stats.avgDurationMs) && (
                            <span>{tr("avg {d}", { d: formatDuration(historyData.stats.avgDurationMs)! })}</span>
                          )}
                          {historyData.tally && historyData.tally.checks > 0 && (
                            <span>{tr("{runs} runs / {checks} checks", { runs: historyData.tally.runs, checks: historyData.tally.checks })}</span>
                          )}
                        </div>
                      </div>
                      {historyData.upcoming.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                          <span className="font-medium text-foreground">{tr("Upcoming")}:</span>
                          {historyData.upcoming.map((at) => (
                            <Badge key={at} size="sm">{whenAt(at, c.now)}</Badge>
                          ))}
                          {historyData.tz && <span className="font-mono">({historyData.tz})</span>}
                        </div>
                      )}
                      {historyData.history.length === 0 ? (
                        <span className="text-muted-foreground">{tr("No finished runs recorded yet.")}</span>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {historyData.history.slice(0, 10).map((run, idx) => {
                            const dur = formatDuration(run.durationMs);
                            return (
                              <div key={`${run.at}-${idx}`} className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Badge tone={run.end === "failed" ? "bad" : run.end === "report" ? "ok" : "neutral"} size="sm">
                                    {run.end === "failed" ? tr("Failed") : run.end === "report" ? tr("Reported") : tr("Quiet")}
                                  </Badge>
                                  <span className="truncate text-foreground">{run.text || (run.end === "quiet" ? tr("Nothing new") : tr("Finished"))}</span>
                                </div>
                                <span className="shrink-0 text-muted-foreground">
                                  {dur ? `${dur} · ` : ""}{ago(run.at)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}
    </Page>
  );
}

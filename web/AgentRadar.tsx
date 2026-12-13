// Agent Radar & Task X-Ray (#/radar, #/radar/<taskId>, G X, ⌘K "Agent Radar"):
// Live cross-task file collision radar, folder hotspots, interactive causal lineage & collision topology graph,
// loop/thrash anomaly forensics, and per-task Execution Rhythm X-Ray inspector.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type RadarSnapshot, type TaskXRay } from "./api.ts";
import type { FileCollision, TaskForensics, TimelineSlice, ToolCategory } from "../server/radar.ts";
import { buildCollisionWarning, filterCollisions, filterRadarTasks, formatCost, formatDuration, layoutRadarGraph } from "./radar.ts";
import { Page } from "./Page.tsx";
import { Badge, Button, CloseX, Dot, Empty, Notice, Progress, Segmented, SkeletonRows, Switch } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { useT } from "./i18n.ts";
import { inOverlay, isTyping } from "./typing.ts";
import "./css/radar.css";

type RadarTab = "collisions" | "topology" | "anomalies" | "tasks";

const CATEGORY_ORDER: ToolCategory[] = ["edit", "read", "shell", "search", "web", "other"];

function severityTone(sev: "critical" | "warning" | "watch" | "info"): "bad" | "warn" | "neutral" | "now" {
  if (sev === "critical") return "bad";
  if (sev === "warning") return "warn";
  if (sev === "watch") return "now";
  return "neutral";
}

function healthTone(band: "healthy" | "watch" | "degraded"): "ok" | "warn" | "bad" {
  if (band === "healthy") return "ok";
  if (band === "watch") return "warn";
  return "bad";
}

function TimelineBar({ slices }: { slices: TimelineSlice[] }) {
  const tr = useT();
  if (slices.length === 0) return null;
  const total = slices.reduce((sum, s) => sum + Math.max(1, s.durationMs), 0);
  return (
    <div className="radar-timeline" role="img" aria-label={tr("Execution rhythm timeline")}>
      {slices.map((s, idx) => {
        const pct = Math.max(2, (Math.max(1, s.durationMs) / total) * 100);
        return (
          <span
            key={`${s.startAt}-${idx}`}
            className={`radar-slice radar-slice-${s.kind}`}
            style={{ width: `${pct}%` }}
            data-tip={`${s.label} · ${formatDuration(s.durationMs)} (${s.count})`}
          />
        );
      })}
    </div>
  );
}

export function AgentRadar({
  initialTaskId,
  onBack,
  onOpenTask,
  onSelectXRay,
}: {
  initialTaskId?: string;
  onBack: () => void;
  onOpenTask: (taskId: string) => void;
  onSelectXRay: (taskId: string | null) => void;
}) {
  const tr = useT();
  const [tab, setTab] = useState<RadarTab>("collisions");
  const [query, setQuery] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [snapshot, setSnapshot] = useState<RadarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId ?? null);
  const [xray, setXray] = useState<TaskXRay | null>(null);
  const [xrayLoading, setXrayLoading] = useState(false);
  const [warnedKeys, setWarnedKeys] = useState<Record<string, boolean>>({});
  const [warningBusy, setWarningBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSelectedTaskId(initialTaskId ?? null);
  }, [initialTaskId]);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.radar({ archived: includeArchived });
      setSnapshot(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("Could not load Agent Radar."));
    } finally {
      setLoading(false);
    }
  }, [includeArchived, tr]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    if (!selectedTaskId) {
      setXray(null);
      return;
    }
    let alive = true;
    setXrayLoading(true);
    api
      .radarTask(selectedTaskId)
      .then((data) => {
        if (alive) setXray(data);
      })
      .catch(() => {
        if (alive) setXray(null);
      })
      .finally(() => {
        if (alive) setXrayLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedTaskId]);

  const selectTask = useCallback(
    (id: string | null) => {
      setSelectedTaskId(id);
      onSelectXRay(id);
    },
    [onSelectXRay],
  );

  // Page keyboard shortcuts: Esc closes X-Ray or goes back, R refreshes, / focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inOverlay(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (selectedTaskId && !initialTaskId) {
          selectTask(null);
        } else {
          onBack();
        }
        return;
      }
      if (isTyping(e)) return;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void loadSnapshot();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [initialTaskId, loadSnapshot, onBack, selectTask, selectedTaskId]);

  const sendCollisionWarning = useCallback(
    async (col: FileCollision, targetId: string) => {
      const key = `${col.file}::${targetId}`;
      if (warnedKeys[key] || warningBusy[key]) return;
      const others = col.tasks.filter((t) => t.id !== targetId).map((t) => t.title);
      const text = buildCollisionWarning(col.displayPath, others);
      setWarningBusy((prev) => ({ ...prev, [key]: true }));
      try {
        await api.reply(targetId, text, "wait");
        setWarnedKeys((prev) => ({ ...prev, [key]: true }));
        setNotice(tr("Sent coordination warning about {file}.", { file: col.displayPath }));
      } catch (e) {
        setNotice(e instanceof Error ? e.message : tr("Could not send warning."));
      } finally {
        setWarningBusy((prev) => ({ ...prev, [key]: false }));
      }
    },
    [tr, warnedKeys, warningBusy],
  );

  const collisions = useMemo(() => filterCollisions(snapshot?.collisions ?? [], query), [snapshot, query]);
  const tasks = useMemo(() => filterRadarTasks(snapshot?.tasks ?? [], query), [snapshot, query]);
  const anomalyTasks = useMemo(() => tasks.filter((t) => t.anomalies.length > 0), [tasks]);
  const graphLayout = useMemo(
    () => layoutRadarGraph(snapshot?.graph.nodes ?? [], snapshot?.graph.edges ?? []),
    [snapshot],
  );

  const summary = snapshot?.summary;

  const categoryLabel = (cat: ToolCategory): string => {
    switch (cat) {
      case "edit":
        return tr("Edits");
      case "read":
        return tr("Reads");
      case "shell":
        return tr("Shell");
      case "search":
        return tr("Search");
      case "web":
        return tr("Web / MCP");
      default:
        return tr("Other");
    }
  };

  const severityLabel = (sev: "critical" | "warning" | "watch" | "info"): string => {
    switch (sev) {
      case "critical":
        return tr("Critical");
      case "warning":
        return tr("Warning");
      case "watch":
        return tr("Watch");
      default:
        return tr("Info");
    }
  };

  const renderTaskCard = (t: TaskForensics) => {
    const isSel = selectedTaskId === t.id;
    return (
      <div key={t.id} className={`radar-task-row ${isSel ? "sel" : ""}`}>
        <div className="radar-task-top">
          <div className="radar-task-name">
            <Dot tone={t.busy ? "ok" : t.status === "archived" ? "muted" : "wait"} pulse={t.busy} />
            <span>{t.title}</span>
            <Badge tone={healthTone(t.healthBand)} size="sm">
              {tr("Health {n}", { n: t.health })}
            </Badge>
            {t.collisionCount > 0 && (
              <Badge tone="bad" size="sm">
                {tr("{n} collisions", { n: t.collisionCount })}
              </Badge>
            )}
          </div>
          <div className="radar-participant-acts">
            <Button size="sm" variant={isSel ? "primary" : "outline"} onClick={() => selectTask(isSel ? null : t.id)}>
              {isSel ? tr("Inspecting") : tr("X-Ray")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenTask(t.id)}>
              {tr("Open")}
            </Button>
          </div>
        </div>
        <div className="radar-meta">
          <span>{t.repo}</span>
          <span>{t.model}</span>
          <span>{tr("{n} tools", { n: t.tools.total })}</span>
          <span className="radar-churn-add">+{t.added}</span>
          <span className="radar-churn-del">-{t.removed}</span>
          <span>{formatCost(t.costUsd)}</span>
        </div>
        {t.timeline.length > 0 && <TimelineBar slices={t.timeline} />}
        {t.anomalies.length > 0 && (
          <div className="radar-meta">
            {t.anomalies.map((a, idx) => (
              <Badge key={`${a.kind}-${idx}`} tone={severityTone(a.severity)} size="sm" tip={a.detail}>
                {a.title}
              </Badge>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <Page
      title={tr("Agent Radar")}
      lede={tr("Live file-collision radar, causal lineage graph, and Task X-Ray forensics across your agents.")}
      onBack={onBack}
      className="radar-page"
    >
      <div className="radar-toolbar">
        <div className="radar-toolbar-left">
          <Segmented
            value={tab}
            onChange={(v) => setTab(v as RadarTab)}
            label={tr("Radar views")}
            options={[
              { value: "collisions", label: tr("Collisions ({n})", { n: snapshot?.collisions.length ?? 0 }) },
              { value: "topology", label: tr("Topology") },
              { value: "anomalies", label: tr("Anomalies ({n})", { n: snapshot?.summary.anomalyCount ?? 0 }) },
              { value: "tasks", label: tr("All tasks ({n})", { n: snapshot?.tasks.length ?? 0 }) },
            ]}
          />
        </div>
        <div className="radar-toolbar-right">
          <Input
            ref={searchRef}
            className="radar-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Filter files, branches, tasks…")}
            aria-label={tr("Filter radar")}
          />
          <span className="radar-toggle">
            <Switch
              checked={includeArchived}
              onCheckedChange={setIncludeArchived}
              aria-label={tr("Include archived")}
            />
            <span>{tr("Archived")}</span>
          </span>
          <Button size="sm" variant="outline" kbd="R" busy={loading} onClick={() => void loadSnapshot()}>
            {tr("Refresh")}
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone="info" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}

      {summary && (
        <div className="radar-kpis">
          <div className="radar-kpi">
            <span className="radar-kpi-label">{tr("Active fleet")}</span>
            <span className="radar-kpi-val">
              {summary.activeCount}
              <Badge tone="ok" size="sm">
                {tr("{n} working", { n: summary.workingCount })}
              </Badge>
            </span>
            <span className="radar-kpi-sub">{tr("{n} waiting for input", { n: summary.waitingCount })}</span>
          </div>
          <div className={`radar-kpi ${summary.criticalCollisionCount > 0 ? "crit" : ""}`}>
            <span className="radar-kpi-label">{tr("File collisions")}</span>
            <span className="radar-kpi-val">
              {summary.collisionCount}
              {summary.criticalCollisionCount > 0 && (
                <Badge tone="bad" size="sm">
                  {tr("{n} critical", { n: summary.criticalCollisionCount })}
                </Badge>
              )}
            </span>
            <span className="radar-kpi-sub">{tr("{n} shared folders", { n: snapshot?.hotspots.length ?? 0 })}</span>
          </div>
          <div className="radar-kpi">
            <span className="radar-kpi-label">{tr("Detected anomalies")}</span>
            <span className="radar-kpi-val">{summary.anomalyCount}</span>
            <span className="radar-kpi-sub">{tr("Average health {n}/100", { n: summary.avgHealth })}</span>
          </div>
          <div className="radar-kpi">
            <span className="radar-kpi-label">{tr("Fleet churn & spend")}</span>
            <span className="radar-kpi-val">{formatCost(summary.totalCostUsd)}</span>
            <span className="radar-kpi-sub">
              <span className="radar-churn-add">+{summary.totalAdded}</span>{" "}
              <span className="radar-churn-del">-{summary.totalRemoved}</span>
            </span>
          </div>
        </div>
      )}

      {loading && !snapshot ? (
        <SkeletonRows rows={5} />
      ) : (
        <div className={`radar-split ${selectedTaskId ? "" : "single"}`}>
          <div className="radar-list">
            {tab === "collisions" && (
              <>
                {collisions.length === 0 ? (
                  <Empty
                    boxed
                    title={tr("No overlapping file edits")}
                    actions={
                      <Button size="sm" variant="outline" onClick={() => setTab("topology")}>
                        {tr("View topology")}
                      </Button>
                    }
                  >
                    {tr("All clear — no active tasks are editing the same file right now.")}
                  </Empty>
                ) : (
                  collisions.map((col) => (
                    <div key={col.file} className={`radar-card ${col.severity === "critical" ? "crit" : col.severity === "warning" ? "warn" : ""}`}>
                      <div className="radar-card-head">
                        <div>
                          <div className="radar-file-path">{col.displayPath}</div>
                          <div className="radar-meta">
                            <span>{col.repo}</span>
                            {col.branches.length > 0 && <span>{col.branches.join(" · ")}</span>}
                            <span className="radar-churn-add">+{col.totalAdded}</span>
                            <span className="radar-churn-del">-{col.totalRemoved}</span>
                          </div>
                        </div>
                        <Badge tone={severityTone(col.severity)}>{severityLabel(col.severity)}</Badge>
                      </div>
                      <div className="radar-participants">
                        {col.tasks.map((p) => {
                          const warnKey = `${col.file}::${p.id}`;
                          const warned = !!warnedKeys[warnKey];
                          return (
                            <div key={p.id} className="radar-participant">
                              <div className="radar-participant-info">
                                <Dot tone={p.busy ? "ok" : "wait"} pulse={p.busy} />
                                <span className="radar-participant-title">{p.title}</span>
                                <Badge tone="neutral" size="sm">
                                  {tr("{n} edits", { n: p.edits })}
                                </Badge>
                                <span className="radar-churn-add">+{p.added}</span>
                                <span className="radar-churn-del">-{p.removed}</span>
                              </div>
                              <div className="radar-participant-acts">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  busy={!!warningBusy[warnKey]}
                                  disabled={warned}
                                  onClick={() => void sendCollisionWarning(col, p.id)}
                                >
                                  {warned ? tr("Warned") : tr("Warn agent")}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => selectTask(p.id)}>
                                  {tr("X-Ray")}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => onOpenTask(p.id)}>
                                  {tr("Open")}
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}

                {(snapshot?.hotspots.length ?? 0) > 0 && (
                  <>
                    <h2 className="radar-section-title">{tr("Shared directory hotspots")}</h2>
                    <div className="radar-hotspots">
                      {snapshot!.hotspots.map((h) => (
                        <div key={`${h.repo}:${h.dir}`} className="radar-hotspot">
                          <span className="radar-hotspot-dir">{h.dir}</span>
                          <Badge tone="neutral" size="sm">
                            {tr("{n} tasks", { n: h.taskCount })}
                          </Badge>
                          <span className="radar-meta">{tr("{n} files", { n: h.fileCount })}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}

            {tab === "topology" && (
              <>
                {graphLayout.nodes.length === 0 ? (
                  <Empty boxed title={tr("No tasks to map")}>
                    {tr("Start a task to see its causal lineage and shared-file relationships here.")}
                  </Empty>
                ) : (
                  <div className="radar-graph-wrap">
                    {/* design-lint: allow interactive causal topology diagram */}
                    <svg
                      className="radar-graph-svg"
                      viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                      role="img"
                      aria-label={tr("Agent causal and collision topology graph")}
                    >
                      {graphLayout.edges.map((e, idx) => (
                        <g key={`${e.from}-${e.to}-${e.kind}-${idx}`}>
                          <path d={e.path} className={`radar-edge radar-edge-${e.kind}`} />
                          {e.label && (
                            <text x={e.midX} y={e.midY - 5} textAnchor="middle" className="radar-edge-label">
                              {e.label.length > 26 ? `${e.label.slice(0, 24)}…` : e.label}
                            </text>
                          )}
                        </g>
                      ))}
                      {graphLayout.nodes.map((n) => {
                        const isSel = selectedTaskId === n.id;
                        const label = n.title.length > 24 ? `${n.title.slice(0, 22)}…` : n.title;
                        return (
                          <g
                            key={n.id}
                            className={`radar-node ${isSel ? "sel" : ""} ${n.collisions > 0 ? "crit" : ""}`}
                            transform={`translate(${n.x}, ${n.y})`}
                            onClick={() => selectTask(n.id)}
                            onDoubleClick={() => onOpenTask(n.id)}
                          >
                            <rect className="radar-node-rect" width={n.w} height={n.h} rx={8} />
                            <text x={12} y={24} className="radar-node-title">
                              {label}
                            </text>
                            <text x={12} y={44} className="radar-node-sub">
                              {`${n.repo} · ${n.health}/100 · ${formatCost(n.costUsd)}`}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                    <div className="radar-legend">
                      <span className="radar-legend-item">
                        <span className="radar-swatch spawn" />
                        {tr("Spawned task")}
                      </span>
                      <span className="radar-legend-item">
                        <span className="radar-swatch mail" />
                        {tr("Agent mail")}
                      </span>
                      <span className="radar-legend-item">
                        <span className="radar-swatch collision" />
                        {tr("File collision")}
                      </span>
                      <span className="radar-legend-item">
                        <span className="radar-swatch split" />
                        {tr("Split / merge")}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}

            {tab === "anomalies" && (
              <>
                {anomalyTasks.length === 0 ? (
                  <Empty boxed title={tr("No anomalies detected")}>
                    {tr("No retry loops, file thrashing, compaction spikes, or stalled runs right now.")}
                  </Empty>
                ) : (
                  anomalyTasks.map(renderTaskCard)
                )}
              </>
            )}

            {tab === "tasks" && (
              <>
                {tasks.length === 0 ? (
                  <Empty boxed title={tr("No matching tasks")}>
                    {tr("Try clearing the filter or including archived tasks.")}
                  </Empty>
                ) : (
                  tasks.map(renderTaskCard)
                )}
              </>
            )}
          </div>

          {selectedTaskId && (
            <aside className="radar-xray" aria-label={tr("Task X-Ray inspector")}>
              <div className="radar-xray-head">
                <div>
                  <h2 className="radar-xray-title">{xray?.task.title ?? tr("Task X-Ray")}</h2>
                  {xray && (
                    <div className="radar-meta">
                      <span>{xray.task.repo}</span>
                      <span>{xray.task.model}</span>
                    </div>
                  )}
                </div>
                <CloseX label={tr("Close X-Ray")} onClick={() => selectTask(null)} />
              </div>

              {xrayLoading && !xray ? (
                <SkeletonRows rows={4} />
              ) : xray ? (
                <>
                  <div className="radar-xray-grid">
                    <div className="radar-stat">
                      <span className="radar-stat-label">{tr("Health score")}</span>
                      <span className="radar-stat-val">{xray.task.health}/100</span>
                    </div>
                    <div className="radar-stat">
                      <span className="radar-stat-label">{tr("Cost")}</span>
                      <span className="radar-stat-val">{formatCost(xray.task.costUsd)}</span>
                    </div>
                    <div className="radar-stat">
                      <span className="radar-stat-label">{tr("Active time")}</span>
                      <span className="radar-stat-val">{formatDuration(xray.task.activeMs)}</span>
                    </div>
                    <div className="radar-stat">
                      <span className="radar-stat-label">{tr("Human wait")}</span>
                      <span className="radar-stat-val">{formatDuration(xray.task.waitMs)}</span>
                    </div>
                  </div>

                  <div>
                    <h3 className="radar-section-title">{tr("Execution rhythm")}</h3>
                    <TimelineBar slices={xray.task.timeline} />
                  </div>

                  <div>
                    <h3 className="radar-section-title">{tr("Tool breakdown")}</h3>
                    {CATEGORY_ORDER.map((cat) => {
                      const count = xray.task.tools.byCategory[cat];
                      const pct = xray.task.tools.total > 0 ? Math.round((count / xray.task.tools.total) * 100) : 0;
                      return (
                        <div key={cat} className="radar-cat-row">
                          <span>{categoryLabel(cat)}</span>
                          <Progress value={pct} size="sm" />
                          <span className="radar-cat-count">{count}</span>
                        </div>
                      );
                    })}
                  </div>

                  {xray.task.anomalies.length > 0 && (
                    <div>
                      <h3 className="radar-section-title">{tr("Diagnostics")}</h3>
                      <div className="radar-list">
                        {xray.task.anomalies.map((a, idx) => (
                          <Notice key={`${a.kind}-${idx}`} tone={a.severity === "critical" ? "danger" : a.severity === "warning" ? "warn" : "info"}>
                            <strong>{a.title}</strong> — {a.detail}
                          </Notice>
                        ))}
                      </div>
                    </div>
                  )}

                  {xray.files.length > 0 && (
                    <div>
                      <h3 className="radar-section-title">{tr("Touched files ({n})", { n: xray.files.length })}</h3>
                      {xray.files.slice(0, 12).map((f) => (
                        <div key={f.path} className="radar-file-row">
                          <span className="radar-file-name" title={f.displayPath}>
                            {f.displayPath}
                          </span>
                          <span className="radar-meta">
                            <span className="radar-churn-add">+{f.added}</span>
                            <span className="radar-churn-del">-{f.removed}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {xray.recentErrors.length > 0 && (
                    <div>
                      <h3 className="radar-section-title">{tr("Recent tool errors")}</h3>
                      <div className="radar-list">
                        {xray.recentErrors.slice(0, 5).map((err) => (
                          <div key={err.id} className="radar-err-item">
                            <span className="radar-err-head">{err.tool}: {err.summary}</span>
                            {err.detail && <span className="radar-err-detail">{err.detail}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <Button variant="primary" onClick={() => onOpenTask(xray.task.id)}>
                    {tr("Open task")}
                  </Button>
                </>
              ) : (
                <Empty size="sm">{tr("Could not load Task X-Ray.")}</Empty>
              )}
            </aside>
          )}
        </div>
      )}
    </Page>
  );
}

// Agent Radar & Task X-Ray forensics engine: live cross-task file collision radar, folder hotspots, causal lineage
// graph (spawns, agent mail, splits/merges, shared-file collisions), execution rhythm timeline, loop/thrash anomaly
// detection, and health scoring. Pure over Task[] + ChatEvent[] so routes and tests share one deterministic engine.
import path from 'node:path';
import { EDIT_TOOLS } from './gitplace.ts';
import type { ChatEvent, Pending, Status, Task } from './store.ts';

export type ToolCategory = 'read' | 'edit' | 'shell' | 'search' | 'web' | 'other';
export type Severity = 'critical' | 'warning' | 'watch' | 'info';
export type HealthBand = 'healthy' | 'watch' | 'degraded';
export type TimelineKind = 'edit' | 'read' | 'shell' | 'search' | 'error' | 'wait' | 'compact' | 'orchestrator' | 'other';
export type AnomalyKind = 'error-burst' | 'file-thrash' | 'compaction-pressure' | 'human-bottleneck' | 'cost-spike';
export type CausalEdgeKind = 'spawn' | 'mail' | 'split' | 'merge' | 'collision';

export type FileTouch = {
  /** Normalized canonical path (posix-style). */
  path: string;
  /** Path relative to the task's cwd when inside it, else the canonical path. */
  displayPath: string;
  edits: number;
  reads: number;
  errors: number;
  added: number;
  removed: number;
  lastAt: number;
  branch: string | null;
};

export type ToolBreakdown = {
  total: number;
  errors: number;
  errorRate: number;
  byCategory: Record<ToolCategory, number>;
};

export type TimelineSlice = {
  kind: TimelineKind;
  startAt: number;
  endAt: number;
  durationMs: number;
  count: number;
  label: string;
};

export type RadarAnomaly = {
  kind: AnomalyKind;
  severity: Severity;
  title: string;
  detail: string;
  at: number;
  file?: string;
};

export type RecentToolError = {
  id: string;
  at: number;
  tool: string;
  summary: string;
  detail: string;
  file?: string;
};

export type CausalRef = {
  from: string;
  to: string;
  kind: Exclude<CausalEdgeKind, 'collision'>;
  label?: string;
};

export type TaskForensics = {
  id: string;
  title: string;
  cwd: string;
  repo: string;
  model: string;
  provider?: string;
  status: Status;
  busy: boolean;
  pending: Pending;
  costUsd: number;
  contextUsed: number;
  contextWindow: number;
  contextPct: number;
  createdAt: number;
  updatedAt: number;
  health: number;
  healthBand: HealthBand;
  tools: ToolBreakdown;
  edits: number;
  filesEdited: number;
  added: number;
  removed: number;
  compactions: number;
  activeMs: number;
  waitMs: number;
  totalMs: number;
  anomalies: RadarAnomaly[];
  timeline: TimelineSlice[];
  topFiles: FileTouch[];
  collisionCount: number;
};

export type CollisionParticipant = {
  id: string;
  title: string;
  status: Status;
  busy: boolean;
  pending: Pending;
  edits: number;
  added: number;
  removed: number;
  branch: string | null;
  lastAt: number;
  model: string;
};

export type FileCollision = {
  file: string;
  displayPath: string;
  repo: string;
  severity: Exclude<Severity, 'info'>;
  sameBranch: boolean;
  branches: string[];
  totalAdded: number;
  totalRemoved: number;
  lastAt: number;
  tasks: CollisionParticipant[];
};

export type FolderHotspot = {
  dir: string;
  repo: string;
  taskCount: number;
  fileCount: number;
  totalChurn: number;
  taskIds: string[];
};

export type RadarNode = {
  id: string;
  title: string;
  status: Status;
  busy: boolean;
  pending: Pending;
  health: number;
  healthBand: HealthBand;
  costUsd: number;
  edits: number;
  collisions: number;
  anomalies: number;
  cwd: string;
  repo: string;
  model: string;
  updatedAt: number;
};

export type RadarEdge = {
  from: string;
  to: string;
  kind: CausalEdgeKind;
  label?: string;
  severity?: Exclude<Severity, 'info'>;
};

export type RadarSummary = {
  scannedTasks: number;
  activeCount: number;
  workingCount: number;
  waitingCount: number;
  collisionCount: number;
  criticalCollisionCount: number;
  anomalyCount: number;
  totalCostUsd: number;
  totalAdded: number;
  totalRemoved: number;
  avgHealth: number;
};

export type RadarSnapshot = {
  generatedAt: number;
  summary: RadarSummary;
  collisions: FileCollision[];
  hotspots: FolderHotspot[];
  graph: { nodes: RadarNode[]; edges: RadarEdge[] };
  tasks: TaskForensics[];
};

export type TaskXRay = {
  generatedAt: number;
  task: TaskForensics;
  files: FileTouch[];
  collisions: FileCollision[];
  edges: RadarEdge[];
  recentErrors: RecentToolError[];
};

const READ_TOOLS = new Set(['Read', 'View', 'NotebookRead', 'ListDir', 'LS']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'Find', 'Search', 'Ripgrep']);
const SHELL_TOOLS = new Set(['Bash', 'Shell', 'Terminal', 'Command', 'RunCommand']);
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch', 'Browser', 'Fetch']);

const DEFAULT_CONTEXT_WINDOW = 400_000;
const MAX_TIMELINE_SLICES = 48;
const MAX_RECENT_ERRORS = 10;
const HUMAN_WAIT_ANOMALY_MS = 30 * 60_000;

/** Normalize a file path from a tool event against a task's cwd into a consistent posix key. */
export function canonicalFile(cwd: string, rawFile: string): string {
  const cleanFile = rawFile.trim().replace(/\\/g, '/');
  if (!cleanFile) return '';
  const cleanCwd = cwd.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (cleanFile.startsWith('/') || /^[A-Za-z]:\//.test(cleanFile)) {
    return path.posix.normalize(cleanFile);
  }
  if (!cleanCwd) return path.posix.normalize(cleanFile);
  return path.posix.normalize(`${cleanCwd}/${cleanFile}`);
}

/** Display path relative to cwd when inside cwd, otherwise the canonical path. */
export function displayFile(cwd: string, canonical: string): string {
  const cleanCwd = cwd.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (cleanCwd && canonical.startsWith(`${cleanCwd}/`)) {
    return canonical.slice(cleanCwd.length + 1);
  }
  return canonical;
}

/** Short human label for a task's working directory (repo/folder name). */
export function repoNameOf(cwd: string): string {
  const clean = cwd.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean) return 'workspace';
  const base = path.posix.basename(clean);
  return base || clean;
}

/** Categorize a tool name into a high-level telemetry bucket. */
export function categorizeTool(name: string): ToolCategory {
  if (EDIT_TOOLS.has(name)) return 'edit';
  if (READ_TOOLS.has(name)) return 'read';
  if (SHELL_TOOLS.has(name)) return 'shell';
  if (SEARCH_TOOLS.has(name)) return 'search';
  if (WEB_TOOLS.has(name)) return 'web';
  const low = name.toLowerCase();
  if (low.includes('edit') || low.includes('write') || low.includes('patch')) return 'edit';
  if (low.includes('read') || low.includes('view')) return 'read';
  if (low.includes('bash') || low.includes('shell') || low.includes('exec') || low.includes('cmd')) return 'shell';
  if (low.includes('grep') || low.includes('glob') || low.includes('search') || low.includes('find')) return 'search';
  if (low.includes('web') || low.includes('http') || low.includes('browser') || low.includes('mcp')) return 'web';
  return 'other';
}

function isEditToolEvent(ev: Extract<ChatEvent, { kind: 'tool' }>): boolean {
  if (EDIT_TOOLS.has(ev.name)) return true;
  if ((ev.added ?? 0) > 0 || (ev.removed ?? 0) > 0) return true;
  return false;
}

function healthBandOf(score: number): HealthBand {
  if (score >= 80) return 'healthy';
  if (score >= 55) return 'watch';
  return 'degraded';
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Collapse adjacent slices of the same kind and cap to MAX_TIMELINE_SLICES for crisp rendering. */
function compactTimeline(raw: TimelineSlice[]): TimelineSlice[] {
  if (raw.length === 0) return [];
  const merged: TimelineSlice[] = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === s.kind && s.startAt - prev.endAt <= 120_000) {
      prev.endAt = Math.max(prev.endAt, s.endAt);
      prev.durationMs = Math.max(1_000, prev.endAt - prev.startAt);
      prev.count += s.count;
    } else {
      merged.push({ ...s });
    }
  }
  if (merged.length <= MAX_TIMELINE_SLICES) return merged;
  const step = merged.length / MAX_TIMELINE_SLICES;
  const out: TimelineSlice[] = [];
  for (let i = 0; i < MAX_TIMELINE_SLICES; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    const chunk = merged.slice(from, to);
    const dominant = chunk.reduce((best, cur) => (cur.kind === 'error' ? cur : cur.durationMs > best.durationMs ? cur : best), chunk[0]);
    const startAt = chunk[0].startAt;
    const endAt = chunk[chunk.length - 1].endAt;
    out.push({
      kind: dominant.kind,
      startAt,
      endAt,
      durationMs: Math.max(1_000, endAt - startAt),
      count: chunk.reduce((sum, x) => sum + x.count, 0),
      label: dominant.label,
    });
  }
  return out;
}

type InternalAnalysis = {
  forensics: TaskForensics;
  files: FileTouch[];
  causal: CausalRef[];
  recentErrors: RecentToolError[];
};

/** Run full forensic analysis on a single task and its chat events. */
export function analyzeTask(task: Task, events: ChatEvent[], now = Date.now()): InternalAnalysis {
  const fileMap = new Map<string, FileTouch>();
  const byCategory: Record<ToolCategory, number> = { read: 0, edit: 0, shell: 0, search: 0, web: 0, other: 0 };
  const rawTimeline: TimelineSlice[] = [];
  const causal: CausalRef[] = [];
  const recentErrors: RecentToolError[] = [];

  if (task.parentTaskId && task.parentTaskId !== task.id) {
    causal.push({ from: task.parentTaskId, to: task.id, kind: 'spawn', label: 'spawned' });
  }

  let totalTools = 0;
  let toolErrors = 0;
  let totalEdits = 0;
  let totalAdded = 0;
  let totalRemoved = 0;
  let compactions = 0;
  let consecutiveErrors = 0;
  let maxConsecutiveErrors = 0;
  let lastErrorBurstAt = 0;
  let activeMs = 0;
  let waitMs = 0;
  let openAskAt: number | null = null;

  const visibleEvents = events.filter((e) => !e.hidden);

  for (let i = 0; i < visibleEvents.length; i++) {
    const ev = visibleEvents[i];
    const nextAt = visibleEvents[i + 1]?.at ?? (task.busy ? now : ev.at);
    const delta = clamp(nextAt - ev.at, 1_000, 60 * 60_000);

    if (ev.kind === 'user') {
      if (openAskAt !== null) {
        const w = Math.max(1_000, ev.at - openAskAt);
        waitMs += w;
        rawTimeline.push({ kind: 'wait', startAt: openAskAt, endAt: ev.at, durationMs: w, count: 1, label: 'Waiting for input' });
        openAskAt = null;
      }
      if (ev.by === 'agent' && ev.fromTask && ev.fromTask !== task.id) {
        causal.push({ from: ev.fromTask, to: task.id, kind: 'mail', label: 'agent mail' });
      }
      continue;
    }

    if (ev.kind === 'ask') {
      if (!ev.answered && !ev.closed) {
        openAskAt = ev.at;
      } else {
        openAskAt = null;
      }
      continue;
    }

    if (ev.kind === 'compact') {
      compactions++;
      rawTimeline.push({ kind: 'compact', startAt: ev.at, endAt: ev.at + 1_000, durationMs: 1_000, count: 1, label: 'Context compacted' });
      continue;
    }

    if (ev.kind === 'orchestrator') {
      rawTimeline.push({ kind: 'orchestrator', startAt: ev.at, endAt: ev.at + 1_000, durationMs: 1_000, count: 1, label: `Orchestrator: ${ev.action}` });
      continue;
    }

    if (ev.kind === 'activity') {
      if ((ev.act === 'split' || ev.act === 'merge') && ev.ref?.id && ev.ref.id !== task.id) {
        causal.push({ from: task.id, to: ev.ref.id, kind: ev.act, label: ev.act });
      }
      continue;
    }

    if (ev.kind === 'done') {
      openAskAt = null;
      const spawned = [...(ev.newTaskIds ?? []), ...(ev.newTaskId ? [ev.newTaskId] : [])];
      for (const childId of spawned) {
        if (childId && childId !== task.id) {
          causal.push({ from: task.id, to: childId, kind: 'spawn', label: 'next step' });
        }
      }
      continue;
    }

    if (ev.kind === 'error') {
      consecutiveErrors++;
      if (consecutiveErrors > maxConsecutiveErrors) {
        maxConsecutiveErrors = consecutiveErrors;
        lastErrorBurstAt = ev.at;
      }
      rawTimeline.push({ kind: 'error', startAt: ev.at, endAt: ev.at + delta, durationMs: delta, count: 1, label: ev.text.slice(0, 80) });
      continue;
    }

    if (ev.kind === 'tool') {
      totalTools++;
      const cat = categorizeTool(ev.name);
      byCategory[cat]++;
      activeMs += Math.min(delta, 5 * 60_000);

      const isEdit = isEditToolEvent(ev);
      const canon = ev.file ? canonicalFile(task.cwd, ev.file) : '';
      if (canon) {
        const existing = fileMap.get(canon) ?? {
          path: canon,
          displayPath: displayFile(task.cwd, canon),
          edits: 0,
          reads: 0,
          errors: 0,
          added: 0,
          removed: 0,
          lastAt: ev.at,
          branch: ev.branch ?? null,
        };
        if (isEdit) {
          existing.edits++;
          existing.added += ev.added ?? 0;
          existing.removed += ev.removed ?? 0;
          totalEdits++;
          totalAdded += ev.added ?? 0;
          totalRemoved += ev.removed ?? 0;
        } else {
          existing.reads++;
        }
        if (ev.isError) existing.errors++;
        if (ev.at >= existing.lastAt) {
          existing.lastAt = ev.at;
          if (ev.branch !== undefined) existing.branch = ev.branch;
        }
        fileMap.set(canon, existing);
      } else if (isEdit) {
        totalEdits++;
        totalAdded += ev.added ?? 0;
        totalRemoved += ev.removed ?? 0;
      }

      if (ev.isError) {
        toolErrors++;
        consecutiveErrors++;
        if (consecutiveErrors > maxConsecutiveErrors) {
          maxConsecutiveErrors = consecutiveErrors;
          lastErrorBurstAt = ev.at;
        }
        recentErrors.push({
          id: ev.id,
          at: ev.at,
          tool: ev.name,
          summary: ev.summary || ev.name,
          detail: (ev.result || ev.input || '').slice(0, 240),
          ...(canon ? { file: displayFile(task.cwd, canon) } : {}),
        });
        rawTimeline.push({ kind: 'error', startAt: ev.at, endAt: ev.at + Math.min(delta, 120_000), durationMs: Math.min(delta, 120_000), count: 1, label: `${ev.name} error` });
      } else {
        consecutiveErrors = 0;
        const sliceKind: TimelineKind = cat === 'web' ? 'other' : cat;
        rawTimeline.push({ kind: sliceKind, startAt: ev.at, endAt: ev.at + Math.min(delta, 120_000), durationMs: Math.min(delta, 120_000), count: 1, label: ev.name });
      }
    }
  }

  // Account for an open ask still waiting right now
  if (openAskAt !== null && task.status !== 'archived') {
    const w = Math.max(1_000, now - openAskAt);
    waitMs += w;
    rawTimeline.push({ kind: 'wait', startAt: openAskAt, endAt: now, durationMs: w, count: 1, label: 'Waiting for input' });
  }

  const files = [...fileMap.values()].sort((a, b) => b.edits - a.edits || b.added + b.removed - (a.added + a.removed) || b.lastAt - a.lastAt);
  const errorRate = totalTools > 0 ? toolErrors / totalTools : 0;
  const contextWindow = task.contextWindow ?? task.reportedContext?.capacity ?? DEFAULT_CONTEXT_WINDOW;
  const contextUsed = task.contextUsed ?? task.reportedContext?.used ?? 0;
  const contextPct = contextWindow > 0 ? clamp(Math.round((contextUsed / contextWindow) * 100), 0, 100) : 0;

  // Detect anomalies
  const anomalies: RadarAnomaly[] = [];
  if (maxConsecutiveErrors >= 3) {
    anomalies.push({
      kind: 'error-burst',
      severity: maxConsecutiveErrors >= 5 || task.busy ? 'critical' : 'warning',
      title: `${maxConsecutiveErrors} consecutive tool errors`,
      detail: 'Repeated failing tool calls suggest a retry loop or blocked command.',
      at: lastErrorBurstAt || task.updatedAt,
    });
  }

  for (const f of files) {
    if (f.edits >= 5) {
      anomalies.push({
        kind: 'file-thrash',
        severity: f.edits >= 8 ? 'critical' : 'warning',
        title: `Heavy churn on ${f.displayPath}`,
        detail: `Edited ${f.edits} times (+${f.added}/-${f.removed})${f.errors > 0 ? ` with ${f.errors} errors` : ''}.`,
        at: f.lastAt,
        file: f.displayPath,
      });
    }
  }

  if (compactions >= 2 || contextPct >= 85) {
    anomalies.push({
      kind: 'compaction-pressure',
      severity: contextPct >= 92 || compactions >= 3 ? 'warning' : 'info',
      title: compactions >= 2 ? `Compacted ${compactions} times` : `Context at ${contextPct}%`,
      detail: 'High context pressure can cause the agent to lose earlier constraints.',
      at: task.updatedAt,
    });
  }

  if (openAskAt !== null && task.status !== 'archived' && now - openAskAt >= HUMAN_WAIT_ANOMALY_MS) {
    const mins = Math.round((now - openAskAt) / 60_000);
    anomalies.push({
      kind: 'human-bottleneck',
      severity: 'info',
      title: `Waiting for input (${mins}m)`,
      detail: 'An unanswered question card is pausing this task.',
      at: openAskAt,
    });
  }

  if (task.costUsd >= 2 && (errorRate >= 0.3 || (totalTools >= 10 && totalEdits === 0))) {
    anomalies.push({
      kind: 'cost-spike',
      severity: 'warning',
      title: `High spend with low output ($${task.costUsd.toFixed(2)})`,
      detail: errorRate >= 0.3 ? `${Math.round(errorRate * 100)}% of tool calls failed.` : `${totalTools} tool calls with no file edits yet.`,
      at: task.updatedAt,
    });
  }

  // Deterministic health score (0-100)
  let health = 100;
  health -= Math.round(errorRate * 45);
  if (maxConsecutiveErrors >= 3) health -= Math.min(25, (maxConsecutiveErrors - 2) * 8);
  const thrashingFiles = files.filter((f) => f.edits >= 5).length;
  health -= Math.min(18, thrashingFiles * 6);
  if (compactions >= 2) health -= Math.min(12, (compactions - 1) * 4);
  if (contextPct >= 85) health -= 6;
  if (task.pending === 'error') health -= 15;
  health = clamp(health, 5, 100);

  const firstAt = visibleEvents[0]?.at ?? task.createdAt;
  const lastAt = visibleEvents[visibleEvents.length - 1]?.at ?? task.updatedAt;
  const totalMs = Math.max(0, lastAt - firstAt);

  return {
    forensics: {
      id: task.id,
      title: task.title || 'Untitled task',
      cwd: task.cwd,
      repo: repoNameOf(task.cwd),
      model: task.model,
      ...(task.provider ? { provider: task.provider } : {}),
      status: task.status,
      busy: task.busy,
      pending: task.pending,
      costUsd: Number((task.costUsd || 0).toFixed(4)),
      contextUsed,
      contextWindow,
      contextPct,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      health,
      healthBand: healthBandOf(health),
      tools: { total: totalTools, errors: toolErrors, errorRate: Number(errorRate.toFixed(3)), byCategory },
      edits: totalEdits,
      filesEdited: files.filter((f) => f.edits > 0).length,
      added: totalAdded,
      removed: totalRemoved,
      compactions,
      activeMs,
      waitMs,
      totalMs,
      anomalies,
      timeline: compactTimeline(rawTimeline),
      topFiles: files.slice(0, 6),
      collisionCount: 0,
    },
    files,
    causal,
    recentErrors: recentErrors.slice(-MAX_RECENT_ERRORS).reverse(),
  };
}

/** Detect cross-task file collisions and folder hotspots across non-archived tasks. */
export function detectCollisions(analyses: InternalAnalysis[]): { collisions: FileCollision[]; hotspots: FolderHotspot[] } {
  const byFile = new Map<string, { repo: string; displayPath: string; participants: CollisionParticipant[] }>();
  const byDir = new Map<string, { repo: string; files: Set<string>; taskIds: Set<string>; churn: number }>();

  for (const a of analyses) {
    if (a.forensics.status === 'archived') continue;
    for (const f of a.files) {
      if (f.edits <= 0) continue;
      const entry = byFile.get(f.path) ?? { repo: a.forensics.repo, displayPath: f.displayPath, participants: [] };
      entry.participants.push({
        id: a.forensics.id,
        title: a.forensics.title,
        status: a.forensics.status,
        busy: a.forensics.busy,
        pending: a.forensics.pending,
        edits: f.edits,
        added: f.added,
        removed: f.removed,
        branch: f.branch,
        lastAt: f.lastAt,
        model: a.forensics.model,
      });
      byFile.set(f.path, entry);

      const dir = path.posix.dirname(f.displayPath);
      const dirKey = `${a.forensics.cwd}::${dir}`;
      const d = byDir.get(dirKey) ?? { repo: a.forensics.repo, files: new Set<string>(), taskIds: new Set<string>(), churn: 0 };
      d.files.add(f.displayPath);
      d.taskIds.add(a.forensics.id);
      d.churn += f.added + f.removed;
      byDir.set(dirKey, d);
    }
  }

  const collisions: FileCollision[] = [];
  for (const [file, info] of byFile.entries()) {
    if (info.participants.length < 2) continue;
    const participants = info.participants.sort((a, b) => Number(b.busy) - Number(a.busy) || b.lastAt - a.lastAt);
    const branches = [...new Set(participants.map((p) => p.branch).filter((b): b is string => !!b))];
    const sameBranch = branches.length <= 1;
    const busyCount = participants.filter((p) => p.busy).length;
    const severity: Exclude<Severity, 'info'> =
      busyCount >= 2 || (busyCount >= 1 && sameBranch) ? 'critical' : sameBranch ? 'warning' : 'watch';

    collisions.push({
      file,
      displayPath: info.displayPath,
      repo: info.repo,
      severity,
      sameBranch,
      branches,
      totalAdded: participants.reduce((s, p) => s + p.added, 0),
      totalRemoved: participants.reduce((s, p) => s + p.removed, 0),
      lastAt: Math.max(...participants.map((p) => p.lastAt)),
      tasks: participants,
    });
  }

  const sevRank: Record<Exclude<Severity, 'info'>, number> = { critical: 0, warning: 1, watch: 2 };
  collisions.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || b.tasks.length - a.tasks.length || b.lastAt - a.lastAt);

  const hotspots: FolderHotspot[] = [];
  for (const [key, d] of byDir.entries()) {
    if (d.taskIds.size < 2) continue;
    const dir = key.split('::')[1] || '.';
    hotspots.push({
      dir: dir === '.' ? d.repo : dir,
      repo: d.repo,
      taskCount: d.taskIds.size,
      fileCount: d.files.size,
      totalChurn: d.churn,
      taskIds: [...d.taskIds],
    });
  }
  hotspots.sort((a, b) => b.taskCount - a.taskCount || b.totalChurn - a.totalChurn);

  return { collisions, hotspots: hotspots.slice(0, 12) };
}

/** Build a complete fleet RadarSnapshot across the visible tasks. */
export function buildRadarSnapshot(
  tasks: Task[],
  loadEvents: (id: string) => ChatEvent[],
  opts: { includeArchived?: boolean; limit?: number; now?: number } = {},
): RadarSnapshot {
  const now = opts.now ?? Date.now();
  const limit = clamp(opts.limit ?? 60, 1, 200);
  const eligible = tasks
    .filter((t) => !t.sideOf && (!t.channel || t.listed))
    .filter((t) => opts.includeArchived || t.status !== 'archived')
    .sort((a, b) => Number(b.busy) - Number(a.busy) || Number(a.status === 'archived') - Number(b.status === 'archived') || b.updatedAt - a.updatedAt)
    .slice(0, limit);

  const analyses = eligible.map((t) => analyzeTask(t, loadEvents(t.id), now));
  const byId = new Map(analyses.map((a) => [a.forensics.id, a]));
  const { collisions, hotspots } = detectCollisions(analyses);

  // Stamp collision counts onto each task's forensics
  for (const col of collisions) {
    for (const p of col.tasks) {
      const a = byId.get(p.id);
      if (a) a.forensics.collisionCount++;
    }
  }

  // Build deduplicated causal + collision graph edges
  const edgeMap = new Map<string, RadarEdge>();
  for (const a of analyses) {
    for (const c of a.causal) {
      if (!byId.has(c.from) || !byId.has(c.to)) continue;
      const key = `${c.from}->${c.to}:${c.kind}`;
      if (!edgeMap.has(key)) edgeMap.set(key, { from: c.from, to: c.to, kind: c.kind, label: c.label });
    }
  }
  for (const col of collisions) {
    for (let i = 0; i < col.tasks.length; i++) {
      for (let j = i + 1; j < col.tasks.length; j++) {
        const [u, v] = [col.tasks[i].id, col.tasks[j].id].sort();
        const key = `${u}<->${v}:collision`;
        const prev = edgeMap.get(key);
        const sevRank: Record<Exclude<Severity, 'info'>, number> = { critical: 0, warning: 1, watch: 2 };
        if (!prev) {
          edgeMap.set(key, { from: u, to: v, kind: 'collision', label: col.displayPath, severity: col.severity });
        } else if (prev.severity && sevRank[col.severity] < sevRank[prev.severity]) {
          prev.severity = col.severity;
        }
      }
    }
  }

  const forensicsList = analyses
    .map((a) => a.forensics)
    .sort(
      (a, b) =>
        b.collisionCount - a.collisionCount ||
        b.anomalies.length - a.anomalies.length ||
        Number(b.busy) - Number(a.busy) ||
        a.health - b.health ||
        b.updatedAt - a.updatedAt,
    );

  const nodes: RadarNode[] = forensicsList.map((f) => ({
    id: f.id,
    title: f.title,
    status: f.status,
    busy: f.busy,
    pending: f.pending,
    health: f.health,
    healthBand: f.healthBand,
    costUsd: f.costUsd,
    edits: f.edits,
    collisions: f.collisionCount,
    anomalies: f.anomalies.length,
    cwd: f.cwd,
    repo: f.repo,
    model: f.model,
    updatedAt: f.updatedAt,
  }));

  const active = forensicsList.filter((f) => f.status !== 'archived');
  const avgHealth = forensicsList.length > 0 ? Math.round(forensicsList.reduce((s, f) => s + f.health, 0) / forensicsList.length) : 100;

  return {
    generatedAt: now,
    summary: {
      scannedTasks: forensicsList.length,
      activeCount: active.length,
      workingCount: active.filter((f) => f.busy).length,
      waitingCount: active.filter((f) => !f.busy && f.status === 'input').length,
      collisionCount: collisions.length,
      criticalCollisionCount: collisions.filter((c) => c.severity === 'critical').length,
      anomalyCount: forensicsList.reduce((s, f) => s + f.anomalies.length, 0),
      totalCostUsd: Number(forensicsList.reduce((s, f) => s + f.costUsd, 0).toFixed(4)),
      totalAdded: forensicsList.reduce((s, f) => s + f.added, 0),
      totalRemoved: forensicsList.reduce((s, f) => s + f.removed, 0),
      avgHealth,
    },
    collisions,
    hotspots,
    graph: { nodes, edges: [...edgeMap.values()] },
    tasks: forensicsList,
  };
}

/** Build a deep per-task X-Ray report including cross-task collisions and recent tool errors. */
export function buildTaskXRay(
  task: Task,
  events: ChatEvent[],
  allTasks: Task[],
  loadEvents: (id: string) => ChatEvent[],
  now = Date.now(),
): TaskXRay {
  const self = analyzeTask(task, events, now);
  const peers = allTasks
    .filter((t) => t.id !== task.id && t.status !== 'archived' && !t.sideOf && (!t.channel || t.listed))
    .slice(0, 60)
    .map((t) => analyzeTask(t, loadEvents(t.id), now));

  const allAnalyses = [self, ...peers];
  const { collisions: allCollisions } = detectCollisions(allAnalyses);
  const collisions = allCollisions.filter((c) => c.tasks.some((p) => p.id === task.id));
  self.forensics.collisionCount = collisions.length;

  const peerIds = new Set(allAnalyses.map((a) => a.forensics.id));
  const edges: RadarEdge[] = [];
  const seen = new Set<string>();
  for (const a of allAnalyses) {
    for (const c of a.causal) {
      if (c.from !== task.id && c.to !== task.id) continue;
      if (!peerIds.has(c.from) || !peerIds.has(c.to)) continue;
      const key = `${c.from}->${c.to}:${c.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: c.from, to: c.to, kind: c.kind, label: c.label });
    }
  }
  for (const col of collisions) {
    for (const p of col.tasks) {
      if (p.id === task.id) continue;
      const key = `${task.id}<->${p.id}:collision:${col.file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: task.id, to: p.id, kind: 'collision', label: col.displayPath, severity: col.severity });
    }
  }

  return {
    generatedAt: now,
    task: self.forensics,
    files: self.files,
    collisions,
    edges,
    recentErrors: self.recentErrors,
  };
}

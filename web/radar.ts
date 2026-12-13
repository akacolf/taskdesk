// Pure client helpers for Agent Radar & Task X-Ray (web/AgentRadar.tsx): deterministic SVG topology layout,
// filtering, duration/cost formatting, and coordination-warning text. Tested in web/radar.test.ts.
import type { FileCollision, RadarEdge, RadarNode, TaskForensics } from '../server/radar.ts';

export type PositionedNode = RadarNode & {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type PositionedEdge = RadarEdge & {
  path: string;
  midX: number;
  midY: number;
};

export type GraphLayout = {
  width: number;
  height: number;
  nodes: PositionedNode[];
  edges: PositionedEdge[];
};

const NODE_W = 208;
const NODE_H = 66;
const COL_GAP = 72;
const ROW_GAP = 26;
const PAD = 28;

/** Format milliseconds into a compact human-readable duration (e.g. "45s", "12m", "2h 15m"). */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/** Format a USD cost compactly. */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}

/** Build a crisp, actionable coordination note sent to an agent when another task is editing the same file. */
export function buildCollisionWarning(displayPath: string, otherTitles: string[]): string {
  const others = otherTitles.filter(Boolean).slice(0, 3).map((t) => `"${t}"`).join(', ');
  if (!others) {
    return `Heads up: another active task is also editing ${displayPath}. Please re-read the file before making further changes to avoid overwriting its edits.`;
  }
  return `Heads up: ${others} is also editing ${displayPath} right now. Please check the latest file contents (and coordinate or pause edits to ${displayPath}) to avoid conflicting changes.`;
}

/** Filter collisions by search query (file path, repo, branch, or participant task title). */
export function filterCollisions(collisions: FileCollision[], query: string): FileCollision[] {
  const q = query.trim().toLowerCase();
  if (!q) return collisions;
  return collisions.filter(
    (c) =>
      c.displayPath.toLowerCase().includes(q) ||
      c.repo.toLowerCase().includes(q) ||
      c.branches.some((b) => b.toLowerCase().includes(q)) ||
      c.tasks.some((t) => t.title.toLowerCase().includes(q)),
  );
}

/** Filter tasks by search query (title, repo, cwd, model, top files, or anomaly titles). */
export function filterRadarTasks(tasks: TaskForensics[], query: string): TaskForensics[] {
  const q = query.trim().toLowerCase();
  if (!q) return tasks;
  return tasks.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      t.repo.toLowerCase().includes(q) ||
      t.model.toLowerCase().includes(q) ||
      t.topFiles.some((f) => f.displayPath.toLowerCase().includes(q)) ||
      t.anomalies.some((a) => a.title.toLowerCase().includes(q)),
  );
}

/** Deterministic layered SVG layout for the Agent Radar causal + collision topology graph. */
export function layoutRadarGraph(nodes: RadarNode[], edges: RadarEdge[]): GraphLayout {
  if (nodes.length === 0) {
    return { width: 640, height: 220, nodes: [], edges: [] };
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const validEdges = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);

  // Separate connected nodes (participating in at least one edge) from standalone nodes
  const connectedIds = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const n of nodes) {
    outgoing.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of validEdges) {
    connectedIds.add(e.from);
    connectedIds.add(e.to);
    outgoing.get(e.from)!.push(e.to);
    if (e.kind !== 'collision') {
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }

  const connected = nodes.filter((n) => connectedIds.has(n.id));
  const standalone = nodes.filter((n) => !connectedIds.has(n.id));

  // Assign layers to connected nodes via BFS from roots (inDegree === 0)
  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const n of connected) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      layer.set(n.id, 0);
      queue.push(n.id);
    }
  }
  // If every connected node is in a cycle/collision-only cluster, seed the first node
  for (const n of connected) {
    if (!layer.has(n.id) && queue.length === 0) {
      layer.set(n.id, 0);
      queue.push(n.id);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curL = layer.get(cur) ?? 0;
    for (const next of outgoing.get(cur) ?? []) {
      const nextL = Math.min(4, curL + 1);
      if (!layer.has(next)) {
        layer.set(next, nextL);
        queue.push(next);
      }
    }
  }
  for (const n of connected) {
    if (!layer.has(n.id)) layer.set(n.id, 0);
  }

  // Group connected nodes by layer
  const cols = new Map<number, RadarNode[]>();
  for (const n of connected) {
    const l = layer.get(n.id) ?? 0;
    const arr = cols.get(l) ?? [];
    arr.push(n);
    cols.set(l, arr);
  }

  const positioned: PositionedNode[] = [];
  const posMap = new Map<string, PositionedNode>();
  let connectedMaxY = PAD;

  const sortedLayers = [...cols.keys()].sort((a, b) => a - b);
  for (const colIdx of sortedLayers) {
    const colNodes = cols.get(colIdx)!;
    const x = PAD + colIdx * (NODE_W + COL_GAP);
    colNodes.forEach((n, rowIdx) => {
      const y = PAD + rowIdx * (NODE_H + ROW_GAP);
      const pn: PositionedNode = { ...n, x, y, w: NODE_W, h: NODE_H };
      positioned.push(pn);
      posMap.set(n.id, pn);
      connectedMaxY = Math.max(connectedMaxY, y + NODE_H);
    });
  }

  // Place standalone nodes in a neat 3-column grid underneath connected nodes
  const standaloneStartY = connected.length > 0 ? connectedMaxY + 42 : PAD;
  const gridCols = Math.max(2, Math.min(3, Math.max(sortedLayers.length, 3)));
  standalone.forEach((n, i) => {
    const col = i % gridCols;
    const row = Math.floor(i / gridCols);
    const x = PAD + col * (NODE_W + 24);
    const y = standaloneStartY + row * (NODE_H + 18);
    const pn: PositionedNode = { ...n, x, y, w: NODE_W, h: NODE_H };
    positioned.push(pn);
    posMap.set(n.id, pn);
  });

  // Build cubic Bezier paths for edges
  const positionedEdges: PositionedEdge[] = [];
  for (const e of validEdges) {
    const a = posMap.get(e.from);
    const b = posMap.get(e.to);
    if (!a || !b) continue;

    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    let path: string;

    if (Math.abs(a.x - b.x) < 10) {
      // Same column: curve cleanly along the right side
      x1 = a.x + a.w;
      y1 = a.y + a.h / 2;
      x2 = b.x + b.w;
      y2 = b.y + b.h / 2;
      const bulge = 44;
      path = `M ${x1} ${y1} C ${x1 + bulge} ${y1}, ${x2 + bulge} ${y2}, ${x2} ${y2}`;
    } else {
      const leftToRight = a.x < b.x;
      x1 = leftToRight ? a.x + a.w : a.x;
      y1 = a.y + a.h / 2;
      x2 = leftToRight ? b.x : b.x + b.w;
      y2 = b.y + b.h / 2;
      const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
      const c1x = leftToRight ? x1 + dx : x1 - dx;
      const c2x = leftToRight ? x2 - dx : x2 + dx;
      path = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
    }

    positionedEdges.push({
      ...e,
      path,
      midX: (x1 + x2) / 2,
      midY: (y1 + y2) / 2,
    });
  }

  const maxX = positioned.reduce((m, n) => Math.max(m, n.x + n.w), 0);
  const maxY = positioned.reduce((m, n) => Math.max(m, n.y + n.h), 0);

  return {
    width: Math.max(640, maxX + PAD + 48),
    height: Math.max(220, maxY + PAD),
    nodes: positioned,
    edges: positionedEdges,
  };
}

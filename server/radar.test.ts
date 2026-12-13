import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeTask, buildRadarSnapshot, buildTaskXRay, canonicalFile, categorizeTool, displayFile } from './radar.ts';
import type { ChatEvent, Task } from './store.ts';

function mkTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: `Task ${overrides.id}`,
    prompt: 'Do work',
    cwd: '/workspace/app',
    model: 'claude-sonnet-4-6',
    status: 'input',
    busy: false,
    pending: 'reply',
    sessionId: null,
    autoTurns: 0,
    costUsd: 0.25,
    createdAt: 1_000_000,
    updatedAt: 1_100_000,
    queue: [],
    lastMode: 'wait',
    ...overrides,
  };
}

function mkTool(id: string, at: number, name: string, extra: Partial<Extract<ChatEvent, { kind: 'tool' }>> = {}): ChatEvent {
  return {
    id,
    at,
    kind: 'tool',
    name,
    summary: `${name} call`,
    input: '{}',
    ...extra,
  };
}

test('canonicalFile and displayFile normalize relative, absolute, and Windows paths', () => {
  assert.equal(canonicalFile('/workspace/app/', 'src/index.ts'), '/workspace/app/src/index.ts');
  assert.equal(canonicalFile('/workspace/app', '/workspace/app/src/../src/index.ts'), '/workspace/app/src/index.ts');
  assert.equal(canonicalFile('C:\\repo\\app', 'src\\main.ts'), 'C:/repo/app/src/main.ts');
  assert.equal(displayFile('/workspace/app', '/workspace/app/src/index.ts'), 'src/index.ts');
  assert.equal(displayFile('/workspace/app', '/other/file.ts'), '/other/file.ts');
});

test('categorizeTool maps built-in and custom tool names accurately', () => {
  assert.equal(categorizeTool('Edit'), 'edit');
  assert.equal(categorizeTool('Write'), 'edit');
  assert.equal(categorizeTool('Read'), 'read');
  assert.equal(categorizeTool('Bash'), 'shell');
  assert.equal(categorizeTool('Grep'), 'search');
  assert.equal(categorizeTool('WebFetch'), 'web');
  assert.equal(categorizeTool('CustomTool'), 'other');
});

test('buildRadarSnapshot detects live file collisions, severity levels, and folder hotspots', () => {
  const t1 = mkTask({ id: 't1', title: 'Refactor auth', status: 'working', busy: true, pending: null });
  const t2 = mkTask({ id: 't2', title: 'Fix login bug', status: 'working', busy: true, pending: null });
  const t3 = mkTask({ id: 't3', title: 'Old archived task', status: 'archived', busy: false, pending: null });
  const t4 = mkTask({ id: 't4', title: 'Add tests', status: 'input', busy: false, pending: 'done' });

  const events: Record<string, ChatEvent[]> = {
    t1: [
      mkTool('e1', 1_001_000, 'Edit', { file: 'server/auth.ts', added: 24, removed: 8, branch: 'main' }),
      mkTool('e2', 1_002_000, 'Edit', { file: 'server/session.ts', added: 10, removed: 2, branch: 'main' }),
    ],
    t2: [
      mkTool('e3', 1_003_000, 'Edit', { file: '/workspace/app/server/auth.ts', added: 12, removed: 4, branch: 'main' }),
    ],
    // Archived task editing the same file must NOT trigger a collision
    t3: [
      mkTool('e4', 1_004_000, 'Edit', { file: 'server/auth.ts', added: 5, removed: 1, branch: 'main' }),
    ],
    // Different file in same folder triggers a folder hotspot, not a file collision
    t4: [
      mkTool('e5', 1_005_000, 'Write', { file: 'server/auth.test.ts', added: 40, removed: 0, branch: 'feat/tests' }),
    ],
  };

  const snap = buildRadarSnapshot([t1, t2, t3, t4], (id) => events[id] ?? [], { now: 1_010_000 });

  assert.equal(snap.summary.activeCount, 3);
  assert.equal(snap.summary.workingCount, 2);
  assert.equal(snap.summary.collisionCount, 1);
  assert.equal(snap.summary.criticalCollisionCount, 1);

  assert.equal(snap.collisions.length, 1);
  assert.equal(snap.collisions[0].displayPath, 'server/auth.ts');
  assert.equal(snap.collisions[0].severity, 'critical');
  assert.equal(snap.collisions[0].sameBranch, true);
  assert.equal(snap.collisions[0].totalAdded, 36);
  assert.equal(snap.collisions[0].totalRemoved, 12);
  assert.deepEqual(
    snap.collisions[0].tasks.map((p) => p.id).sort(),
    ['t1', 't2'],
  );

  // Folder hotspot on "server" involves t1, t2, t4
  assert.ok(snap.hotspots.some((h) => h.dir === 'server' && h.taskCount === 3));

  // Collision edge exists in the graph
  const colEdge = snap.graph.edges.find((e) => e.kind === 'collision');
  assert.ok(colEdge);
  assert.equal(colEdge.severity, 'critical');
  assert.equal(colEdge.label, 'server/auth.ts');
});

test('buildRadarSnapshot extracts causal edges: spawn, agent mail, split, and merge', () => {
  const parent = mkTask({ id: 'parent', title: 'Parent task' });
  const child = mkTask({ id: 'child', title: 'Child task', parentTaskId: 'parent' });
  const peer = mkTask({ id: 'peer', title: 'Peer task' });

  const events: Record<string, ChatEvent[]> = {
    parent: [
      { id: 'a1', at: 1_001_000, kind: 'activity', act: 'split', text: 'Split off', ref: { id: 'peer', title: 'Peer task' } },
    ],
    child: [],
    peer: [
      { id: 'u1', at: 1_002_000, kind: 'user', text: 'Heads up from child', by: 'agent', mode: 'wait', fromTask: 'child' },
    ],
  };

  const snap = buildRadarSnapshot([parent, child, peer], (id) => events[id] ?? [], { now: 1_010_000 });
  const kinds = snap.graph.edges.map((e) => `${e.from}->${e.to}:${e.kind}`).sort();
  assert.deepEqual(kinds, ['child->peer:mail', 'parent->child:spawn', 'parent->peer:split']);
});

test('analyzeTask detects error bursts, file thrash, compaction pressure, human bottleneck, and cost spikes', () => {
  const now = 5_000_000;
  const task = mkTask({
    id: 'noisy',
    status: 'working',
    busy: true,
    pending: null,
    costUsd: 3.5,
    contextUsed: 370_000,
    contextWindow: 400_000,
  });

  const events: ChatEvent[] = [
    mkTool('t1', 1_000_000, 'Bash', { isError: true, result: 'exit 1' }),
    mkTool('t2', 1_005_000, 'Bash', { isError: true, result: 'exit 1' }),
    mkTool('t3', 1_010_000, 'Bash', { isError: true, result: 'exit 1' }),
    mkTool('t4', 1_015_000, 'Edit', { file: 'web/App.tsx', added: 5, removed: 4 }),
    mkTool('t5', 1_020_000, 'Edit', { file: 'web/App.tsx', added: 3, removed: 3 }),
    mkTool('t6', 1_025_000, 'Edit', { file: 'web/App.tsx', added: 4, removed: 2 }),
    mkTool('t7', 1_030_000, 'Edit', { file: 'web/App.tsx', added: 2, removed: 2 }),
    mkTool('t8', 1_035_000, 'Edit', { file: 'web/App.tsx', added: 6, removed: 1 }),
    { id: 'c1', at: 1_040_000, kind: 'compact', before: 350_000, after: 80_000, trigger: 'auto' },
    { id: 'c2', at: 1_045_000, kind: 'compact', before: 360_000, after: 90_000, trigger: 'auto' },
    { id: 'ask1', at: now - 45 * 60_000, kind: 'ask', question: 'Proceed?', options: [], links: [], commands: [] },
  ];

  const { forensics, recentErrors } = analyzeTask(task, events, now);
  const anomalyKinds = new Set(forensics.anomalies.map((a) => a.kind));

  assert.ok(anomalyKinds.has('error-burst'));
  assert.ok(anomalyKinds.has('file-thrash'));
  assert.ok(anomalyKinds.has('compaction-pressure'));
  assert.ok(anomalyKinds.has('human-bottleneck'));
  assert.ok(anomalyKinds.has('cost-spike'));
  assert.ok(forensics.health < 60, `expected degraded health, got ${forensics.health}`);
  assert.equal(recentErrors.length, 3);
  assert.ok(forensics.waitMs >= 45 * 60_000);
  assert.ok(forensics.timeline.length > 0);
});

test('buildTaskXRay returns per-task collisions, files, and recent errors', () => {
  const a = mkTask({ id: 'a', status: 'working', busy: true, pending: null });
  const b = mkTask({ id: 'b', status: 'input', busy: false, pending: 'reply' });
  const evs: Record<string, ChatEvent[]> = {
    a: [
      mkTool('e1', 1_000_000, 'Edit', { file: 'shared.ts', added: 15, removed: 3, branch: 'main' }),
      mkTool('e2', 1_002_000, 'Bash', { isError: true, summary: 'npm test', result: 'AssertionError' }),
    ],
    b: [
      mkTool('e3', 1_003_000, 'Edit', { file: 'shared.ts', added: 8, removed: 1, branch: 'main' }),
    ],
  };

  const xray = buildTaskXRay(a, evs.a, [a, b], (id) => evs[id] ?? [], 1_010_000);
  assert.equal(xray.task.id, 'a');
  assert.equal(xray.task.collisionCount, 1);
  assert.equal(xray.collisions.length, 1);
  assert.equal(xray.files.length, 1);
  assert.equal(xray.recentErrors.length, 1);
  assert.equal(xray.recentErrors[0].summary, 'npm test');
});

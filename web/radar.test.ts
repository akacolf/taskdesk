import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCollisionWarning, filterCollisions, filterRadarTasks, formatCost, formatDuration, layoutRadarGraph } from './radar.ts';
import type { FileCollision, RadarEdge, RadarNode, TaskForensics } from '../server/radar.ts';

test('formatDuration and formatCost format edge and typical values cleanly', () => {
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(45_000), '45s');
  assert.equal(formatDuration(12 * 60_000), '12m');
  assert.equal(formatDuration(135 * 60_000), '2h 15m');
  assert.equal(formatCost(0), '$0.00');
  assert.equal(formatCost(0.004), '<$0.01');
  assert.equal(formatCost(1.5), '$1.50');
});

test('buildCollisionWarning names colliding file and peer tasks', () => {
  const msg = buildCollisionWarning('server/store.ts', ['Refactor auth', 'Fix tests']);
  assert.ok(msg.includes('server/store.ts'));
  assert.ok(msg.includes('"Refactor auth"'));
  assert.ok(msg.includes('"Fix tests"'));
});

test('layoutRadarGraph positions connected layers and standalone nodes with valid SVG paths', () => {
  const mkNode = (id: string): RadarNode => ({
    id,
    title: `Node ${id}`,
    status: 'working',
    busy: true,
    pending: null,
    health: 92,
    healthBand: 'healthy',
    costUsd: 0.4,
    edits: 3,
    collisions: 0,
    anomalies: 0,
    cwd: '/app',
    repo: 'app',
    model: 'claude-sonnet-4-6',
    updatedAt: 1000,
  });

  const nodes = [mkNode('a'), mkNode('b'), mkNode('c')];
  const edges: RadarEdge[] = [{ from: 'a', to: 'b', kind: 'spawn', label: 'spawned' }];
  const layout = layoutRadarGraph(nodes, edges);

  assert.equal(layout.nodes.length, 3);
  assert.equal(layout.edges.length, 1);
  assert.ok(layout.edges[0].path.startsWith('M '));

  const na = layout.nodes.find((n) => n.id === 'a')!;
  const nb = layout.nodes.find((n) => n.id === 'b')!;
  const nc = layout.nodes.find((n) => n.id === 'c')!;
  assert.ok(nb.x > na.x, 'child node should be placed to the right of parent');
  assert.ok(nc.y > na.y, 'standalone node should be placed below connected layers');
});

test('filterCollisions and filterRadarTasks match by file, repo, and task title', () => {
  const col: FileCollision = {
    file: '/app/server/auth.ts',
    displayPath: 'server/auth.ts',
    repo: 'app',
    severity: 'critical',
    sameBranch: true,
    branches: ['main'],
    totalAdded: 20,
    totalRemoved: 5,
    lastAt: 1000,
    tasks: [
      { id: 't1', title: 'Fix OAuth', status: 'working', busy: true, pending: null, edits: 2, added: 10, removed: 2, branch: 'main', lastAt: 1000, model: 'sonnet' },
    ],
  };
  assert.equal(filterCollisions([col], 'oauth').length, 1);
  assert.equal(filterCollisions([col], 'server/auth').length, 1);
  assert.equal(filterCollisions([col], 'nope').length, 0);

  const tf: TaskForensics = {
    id: 't1',
    title: 'Fix OAuth',
    cwd: '/app',
    repo: 'app',
    model: 'sonnet',
    status: 'working',
    busy: true,
    pending: null,
    costUsd: 0.5,
    contextUsed: 1000,
    contextWindow: 400000,
    contextPct: 0,
    createdAt: 100,
    updatedAt: 1000,
    health: 95,
    healthBand: 'healthy',
    tools: { total: 4, errors: 0, errorRate: 0, byCategory: { read: 2, edit: 2, shell: 0, search: 0, web: 0, other: 0 } },
    edits: 2,
    filesEdited: 1,
    added: 10,
    removed: 2,
    compactions: 0,
    activeMs: 5000,
    waitMs: 0,
    totalMs: 5000,
    anomalies: [],
    timeline: [],
    topFiles: [],
    collisionCount: 1,
  };
  assert.equal(filterRadarTasks([tf], 'oauth').length, 1);
  assert.equal(filterRadarTasks([tf], 'sonnet').length, 1);
  assert.equal(filterRadarTasks([tf], 'other').length, 0);
});

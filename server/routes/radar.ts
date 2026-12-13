// GET /api/radar: live fleet collision radar, causal lineage graph and task forensics across visible tasks.
// GET /api/radar/task/:id: deep per-task X-Ray report (file mutations, collisions, execution timeline, recent errors).
import type { Router } from './router.ts';
import { json, jsonGz, route } from './router.ts';
import { can } from '../authz.ts';
import { getEvents, getTask, listTasks } from '../store.ts';
import { buildRadarSnapshot, buildTaskXRay } from '../radar.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'radar' || method !== 'GET') return false;

    // GET /api/radar
    if (parts.length === 2) {
      const includeArchived = url.searchParams.get('archived') === '1' || url.searchParams.get('archived') === 'true';
      const limitParam = Number(url.searchParams.get('limit'));
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(200, Math.max(1, limitParam)) : 60;
      const visible = listTasks().filter((t) => can(ctx, t, 'read'));
      const snapshot = buildRadarSnapshot(visible, (id) => getEvents(id), { includeArchived, limit });
      return jsonGz(req, res, 200, snapshot);
    }

    // GET /api/radar/task/:id
    if (parts.length === 4 && parts[2] === 'task') {
      const id = decodeURIComponent(parts[3]);
      const task = getTask(id);
      if (!task || !can(ctx, task, 'read')) return json(res, 404, { error: 'Task not found' });
      const visible = listTasks().filter((t) => can(ctx, t, 'read'));
      const xray = buildTaskXRay(task, getEvents(task.id), visible, (tid) => getEvents(tid));
      return jsonGz(req, res, 200, xray);
    }

    return false;
  });
}

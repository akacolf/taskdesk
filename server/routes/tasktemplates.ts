// Task templates API (server/tasktemplates.ts):
//   GET    /api/task-templates          → { templates }
//   POST   /api/task-templates          → { template, before }
//   DELETE /api/task-templates/:id      → { template }
//   POST   /api/task-templates/:id/use  → { template }
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { deleteTaskTemplate, listTaskTemplates, markTaskTemplateUsed, saveTaskTemplate } from '../tasktemplates.ts';

function decodeId(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'task-templates') return false;
    const person = ctx.person;

    if (parts.length === 2 && method === 'GET') {
      return json(res, 200, { templates: listTaskTemplates(person) });
    }
    if (parts.length === 2 && method === 'POST') {
      const r = saveTaskTemplate(person, await readBody(req));
      return 'error' in r ? json(res, r.status, { error: r.error }) : json(res, 200, r);
    }
    if (parts.length === 3 && method === 'DELETE') {
      const id = decodeId(parts[2]);
      if (!id) return json(res, 400, { error: 'Invalid template id.' });
      const deleted = deleteTaskTemplate(person, id);
      return deleted ? json(res, 200, { template: deleted }) : json(res, 404, { error: 'Template not found.' });
    }
    if (parts.length === 4 && parts[3] === 'use' && method === 'POST') {
      const id = decodeId(parts[2]);
      if (!id) return json(res, 400, { error: 'Invalid template id.' });
      const updated = markTaskTemplateUsed(person, id);
      return updated ? json(res, 200, { template: updated }) : json(res, 404, { error: 'Template not found.' });
    }
    return json(res, 404, { error: 'Not found' });
  });
}

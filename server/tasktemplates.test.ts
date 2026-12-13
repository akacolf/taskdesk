import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-templates-'));
process.env.TASKDESK_DATA = tmpDir;

const store = await import('./tasktemplates.ts');
const routes = await import('./routes/tasktemplates.ts');
const { Router } = await import('./routes/router.ts');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(tmpDir, 'task-templates.json'), { force: true });
  fs.rmSync(path.join(tmpDir, 'people'), { recursive: true, force: true });
});

async function withServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

describe('task templates store & HTTP routes', () => {
  test('CRUD, duplicate name guard, usage tracking, per-person isolation, and corrupt file recovery', () => {
    const r1 = store.saveTaskTemplate('alice', {
      name: 'Review PR',
      prompt: 'Review PR {{pr}} thoroughly.',
      tags: ['review', 'git'],
    }, 1000);
    assert.ok('template' in r1);
    assert.equal(r1.before, null);

    // Duplicate name (case-insensitive) returns 409
    const dup = store.saveTaskTemplate('alice', { name: 'review pr', prompt: 'Other' }, 1001);
    assert.ok('error' in dup && dup.status === 409);

    // Bob does not see Alice's templates and can use the same name
    assert.deepEqual(store.listTaskTemplates('bob'), []);
    const bob = store.saveTaskTemplate('bob', { name: 'Review PR', prompt: 'Bob prompt' }, 1002);
    assert.ok('template' in bob);

    // Usage counter increments
    const used = store.markTaskTemplateUsed('alice', r1.template.id, 2000);
    assert.ok(used);
    assert.equal(used.useCount, 1);
    assert.equal(used.lastUsedAt, 2000);

    // Delete returns removed template
    const deleted = store.deleteTaskTemplate('alice', r1.template.id);
    assert.ok(deleted);
    assert.equal(deleted.id, r1.template.id);
    assert.deepEqual(store.listTaskTemplates('alice'), []);

    // Corrupt JSON is set aside safely
    const file = path.join(tmpDir, 'people', 'alice', 'task-templates.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{broken-json');
    assert.deepEqual(store.listTaskTemplates('alice'), []);
  });

  test('HTTP routes GET, POST, DELETE, and POST /:id/use work end to end', async () => {
    const router = new Router();
    routes.register(router);

    await withServer(
      (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        void router.handle({ person: null, actor: { kind: 'system' } }, req, res, url);
      },
      async (base) => {
        const createRes = await fetch(`${base}/api/task-templates`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Release notes', prompt: 'Summarize commits since {{tag}}', tags: ['release'] }),
        });
        assert.equal(createRes.status, 200);
        const created = (await createRes.json()) as { template: { id: string; name: string; useCount: number } };
        assert.equal(created.template.name, 'Release notes');
        assert.equal(created.template.useCount, 0);

        const useRes = await fetch(`${base}/api/task-templates/${created.template.id}/use`, { method: 'POST' });
        assert.equal(useRes.status, 200);
        const used = (await useRes.json()) as { template: { useCount: number } };
        assert.equal(used.template.useCount, 1);

        const listRes = await fetch(`${base}/api/task-templates`);
        assert.equal(listRes.status, 200);
        const listed = (await listRes.json()) as { templates: { id: string; useCount: number }[] };
        assert.equal(listed.templates.length, 1);
        assert.equal(listed.templates[0].useCount, 1);

        const delRes = await fetch(`${base}/api/task-templates/${created.template.id}`, { method: 'DELETE' });
        assert.equal(delRes.status, 200);
        const listAfter = (await (await fetch(`${base}/api/task-templates`)).json()) as { templates: unknown[] };
        assert.equal(listAfter.templates.length, 0);
      },
    );
  });
});

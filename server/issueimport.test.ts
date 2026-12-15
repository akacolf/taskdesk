// The Linear import (server/issueimport.ts importLinear) reads every page of open issues and ends by itself.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-issueimport-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.LINEAR_API_KEY = 'lin_test';
fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { importLinear } = await import('./issueimport.ts');

const node = (n: number) => ({
  id: `lin-${n}`,
  identifier: `TST-${n}`,
  title: `Issue ${n}`,
  priority: 2,
  url: `https://linear.app/acme/issue/TST-${n}`,
  createdAt: '2026-03-01T00:00:00.000Z',
  state: { name: 'Todo', type: 'unstarted' },
  team: { key: 'TST', name: 'Test team' },
  labels: { nodes: [] },
});

test('every open issue comes over, also past the first 30 pages; a list that stops moving on ends with an error', async () => {
  let pages = 45;
  let next = (page: number) => String(page + 1);
  let asked = 0;
  mock.method(globalThis, 'fetch', async (_url: string, init: { body: string }) => {
    if (++asked > 100) throw new Error('the import asks again and again');
    const page = Number((JSON.parse(init.body) as { variables: { after: string | null } }).variables.after ?? 1);
    return Response.json({ data: { issues: { nodes: [node(page)], pageInfo: { hasNextPage: page < pages, endCursor: next(page) } } } });
  });
  assert.equal((await importLinear(null)).added, 45);
  assert.deepEqual(await importLinear(null), { added: 0, skipped: 45, groups: [] });
  asked = 0;
  pages = 1000;
  next = () => '2';
  await assert.rejects(importLinear(null), /stopped sending the list/);
});

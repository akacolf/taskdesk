// Taskdesk memory (memory.ts, docs/memory.md): Settings › Memory and the nightly curator. The person's own store; their
// agents may use every call (the `api` tool), like the memory_* tools. On a shared server each call runs as the person.
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { actingPerson } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { getSettings } from '../settings.ts';
import { memoryChanged, memoryMode, memoryOp, type MemoryWho } from '../memory.ts';
import { dayMessages } from '../memoryday.ts';
import { getEvents, listTasks } from '../store.ts';
import { privateMode } from '../private.ts';
import type { SaveInput } from '../../kit/lib/memstore.mjs';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'memory') return false;
    const me = actingPerson(ctx);
    if (isMultiplayer() && !me) return json(res, 403, { error: 'Only the person (or their own agents) can use their memory.' });
    // The private side (a computer's own Taskdesk while a server is set up) shows and changes its own folder, never the store.
    const who: MemoryWho = { person: isMultiplayer() ? me!.id : null, priv: !isMultiplayer() && privateMode() };
    const fail = (e: unknown) => json(res, 400, { error: (e as Error).message });
    try {
      // GET /api/memory: the notes (no bodies), what the curator would look at, the trash, the mode.
      if (parts.length === 2 && method === 'GET') {
        const mode = memoryMode(who.person);
        const list = await memoryOp(who, 'list');
        return json(res, 200, { mode, setting: getSettings().memory, ...list });
      }
      // GET /api/memory/search?q=
      if (parts[2] === 'search' && parts.length === 3 && method === 'GET') {
        return json(res, 200, await memoryOp(who, 'search', { query: url.searchParams.get('q') ?? '', limit: Number(url.searchParams.get('limit')) || 20 }));
      }
      // GET /api/memory/day?since=<ms or ISO>: the person's messages of the day across their tasks (the curator's input).
      if (parts[2] === 'day' && parts.length === 3 && method === 'GET') {
        const raw = url.searchParams.get('since');
        const since = raw ? (/^\d+$/.test(raw) ? Number(raw) : Date.parse(raw)) : Date.now() - 24 * 3600_000;
        if (!Number.isFinite(since)) return json(res, 400, { error: 'since must be a time (ms or ISO)' });
        return json(res, 200, { since, ...dayMessages(listTasks(), getEvents, who.person, since) });
      }
      // POST /api/memory/import: Claude Code's memory folders into the store now (also points Claude Code at it).
      if (parts[2] === 'import' && parts.length === 3 && method === 'POST') {
        const r = await memoryOp(who, 'import', { adopt: true });
        memoryChanged(who);
        return json(res, 200, r);
      }
      // POST /api/memory/reindex: MEMORY.md again from the notes.
      if (parts[2] === 'reindex' && parts.length === 3 && method === 'POST') {
        const r = await memoryOp(who, 'reindex');
        memoryChanged(who);
        return json(res, 200, r);
      }
      // GET /api/memory/export?format=json|md: portable backup bundle or Markdown export.
      if (parts[2] === 'export' && parts.length === 3 && method === 'GET') {
        const format = url.searchParams.get('format') === 'md' ? 'md' : 'json';
        return json(res, 200, await memoryOp(who, 'export', { format }));
      }
      // POST /api/memory/import-bundle: dry-run preview or apply a JSON backup bundle.
      if (parts[2] === 'import-bundle' && parts.length === 3 && method === 'POST') {
        const b = (await readBody(req)) as { bundle?: unknown; overwrite?: boolean; dryRun?: boolean };
        const r = await memoryOp(who, 'import-bundle', { bundle: b.bundle, overwrite: !!b.overwrite, dryRun: !!b.dryRun });
        if (!r.dryRun && (r.added.length || r.updated.length)) memoryChanged(who);
        return json(res, 200, r);
      }
      if (parts[2] === 'notes') {
        // POST /api/memory/notes: save (create or update) one note.
        if (parts.length === 3 && method === 'POST') {
          const b = (await readBody(req)) as Partial<SaveInput>;
          const r = await memoryOp(who, 'save', { ...b, source: b.source ?? (ctx.actor.kind === 'agent' || ctx.via ? `task:${ctx.via ?? 'agent'}` : 'person') } as SaveInput);
          memoryChanged(who);
          return json(res, 200, r);
        }
        const name = parts[3];
        if (!name || !NAME.test(name)) return json(res, 400, { error: 'Not a note name' });
        if (parts.length === 4 && method === 'GET') {
          const note = await memoryOp(who, 'get', { name });
          return note ? json(res, 200, note) : json(res, 404, { error: `No note named ${name}` });
        }
        // DELETE: to the trash (restore brings it back).
        if (parts.length === 4 && method === 'DELETE') {
          const r = await memoryOp(who, 'forget', { name });
          memoryChanged(who);
          return json(res, 200, r);
        }
        if (parts[4] === 'restore' && parts.length === 5 && method === 'POST') {
          const r = await memoryOp(who, 'restore', { name });
          memoryChanged(who);
          return json(res, 200, r);
        }
      }
    } catch (e) {
      return fail(e);
    }
    return false;
  });
}


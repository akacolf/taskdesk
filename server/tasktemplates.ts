// Per-person reusable task templates (web/tasktemplates.ts has the pure rules; server/routes/tasktemplates.ts the API).
// Stored in <DATA_DIR>/task-templates.json (single-user) or <DATA_DIR>/people/<id>/task-templates.json (multiplayer).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';
import { setAside } from './setaside.ts';
import { cleanTaskTemplate, MAX_TASK_TEMPLATES, sortTaskTemplates, type TaskTemplate } from '../web/tasktemplates.ts';

export type { TaskTemplate } from '../web/tasktemplates.ts';

const fileOf = (person: string | null) =>
  person ? path.join(DATA_DIR, 'people', person, 'task-templates.json') : path.join(DATA_DIR, 'task-templates.json');

export function listTaskTemplates(person: string | null): TaskTemplate[] {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(person), 'utf8')) as { templates?: unknown };
    if (!Array.isArray(raw.templates)) return [];
    const valid = raw.templates.filter(
      (t): t is TaskTemplate =>
        !!t &&
        typeof t === 'object' &&
        typeof (t as TaskTemplate).id === 'string' &&
        typeof (t as TaskTemplate).name === 'string' &&
        typeof (t as TaskTemplate).prompt === 'string',
    );
    return sortTaskTemplates(valid);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') setAside(fileOf(person), e);
    return [];
  }
}

function writeTemplates(person: string | null, list: TaskTemplate[]): void {
  const file = fileOf(person);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeSync(fd, JSON.stringify({ templates: list }, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    // ignore on filesystems without POSIX modes
  }
  fs.renameSync(tmp, file);
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Creates or updates a task template. Supplying a new id recreates it with that id (for Undo). */
export function saveTaskTemplate(
  person: string | null,
  body: unknown,
  now = Date.now(),
): { template: TaskTemplate; before: TaskTemplate | null } | { error: string; status: number } {
  const want = (body as { id?: unknown } | null)?.id;
  if (want != null && (typeof want !== 'string' || !ID_RE.test(want))) {
    return { error: 'Not a valid template id.', status: 400 };
  }
  const list = listTaskTemplates(person);
  const idx = typeof want === 'string' ? list.findIndex((t) => t.id === want) : -1;
  if (idx < 0 && list.length >= MAX_TASK_TEMPLATES) {
    return { error: `At most ${MAX_TASK_TEMPLATES} task templates.`, status: 400 };
  }
  const before = idx >= 0 ? list[idx] : null;
  const id = typeof want === 'string' ? want : crypto.randomBytes(6).toString('hex');
  const res = cleanTaskTemplate(body, id, now, before);
  if ('error' in res) return { error: res.error, status: 400 };

  const lower = res.template.name.toLowerCase();
  if (list.some((t, i) => i !== idx && t.name.toLowerCase() === lower)) {
    return { error: `A template named “${res.template.name}” already exists.`, status: 409 };
  }
  if (idx >= 0) list[idx] = res.template;
  else list.push(res.template);
  writeTemplates(person, list);
  return { template: res.template, before };
}

export function deleteTaskTemplate(person: string | null, id: string): TaskTemplate | null {
  const list = listTaskTemplates(person);
  const found = list.find((t) => t.id === id);
  if (!found) return null;
  writeTemplates(person, list.filter((t) => t.id !== id));
  return found;
}

export function markTaskTemplateUsed(person: string | null, id: string, now = Date.now()): TaskTemplate | null {
  const list = listTaskTemplates(person);
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) return null;
  const updated: TaskTemplate = {
    ...list[idx],
    useCount: (list[idx].useCount ?? 0) + 1,
    lastUsedAt: now,
  };
  list[idx] = updated;
  writeTemplates(person, list);
  return updated;
}

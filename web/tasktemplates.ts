// Pure rules and helpers for reusable task templates (server/tasktemplates.ts, web/TaskTemplates.tsx).
// Templates store a reusable prompt with optional {{variable}} placeholders, description, tags, and default folder.

export const MAX_TASK_TEMPLATES = 100;
export const MAX_TEMPLATE_NAME = 80;
export const MAX_TEMPLATE_PROMPT = 32_000;
export const MAX_TEMPLATE_DESC = 200;
export const MAX_TEMPLATE_TAGS = 8;
export const MAX_TEMPLATE_TAG_LEN = 24;

export type TaskTemplate = {
  id: string;
  name: string;
  prompt: string;
  description?: string;
  cwd?: string;
  tags?: string[];
  useCount: number;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
};

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z][A-Za-z0-9_ .-]{0,39}?)\s*\}\}/g;

/** Extracts unique {{placeholder}} variable names in order of first appearance. */
export function extractPlaceholders(prompt: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of prompt.matchAll(PLACEHOLDER_RE)) {
    const key = m[1].trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** Replaces {{placeholder}} tokens with provided non-empty values; empty values leave the placeholder intact. */
export function renderTemplatePrompt(prompt: string, values: Record<string, string>): string {
  return prompt.replace(PLACEHOLDER_RE, (full, rawKey: string) => {
    const key = rawKey.trim();
    const val = values[key];
    return typeof val === 'string' && val.trim().length > 0 ? val : full;
  });
}

function cleanTags(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = item.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_TEMPLATE_TAG_LEN);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TEMPLATE_TAGS) break;
  }
  return out.length ? out : undefined;
}

/** Validates and normalizes an incoming template payload. */
export function cleanTaskTemplate(
  body: unknown,
  id: string,
  now = Date.now(),
  existing: TaskTemplate | null = null,
): { template: TaskTemplate } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Template body must be an object.' };
  const b = body as Record<string, unknown>;
  const name = typeof b.name === 'string' ? b.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { error: 'Give the template a name.' };
  if (name.length > MAX_TEMPLATE_NAME) return { error: `Template name is at most ${MAX_TEMPLATE_NAME} characters.` };

  const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
  if (!prompt) return { error: 'Template prompt is required.' };
  if (prompt.length > MAX_TEMPLATE_PROMPT) return { error: `Template prompt is at most ${MAX_TEMPLATE_PROMPT} characters.` };

  const desc = typeof b.description === 'string' ? b.description.trim().replace(/\s+/g, ' ').slice(0, MAX_TEMPLATE_DESC) : '';
  const cwd = typeof b.cwd === 'string' ? b.cwd.trim() : '';
  const tags = cleanTags(b.tags);

  const template: TaskTemplate = {
    id,
    name,
    prompt,
    ...(desc ? { description: desc } : {}),
    ...(cwd ? { cwd } : {}),
    ...(tags ? { tags } : {}),
    useCount: existing?.useCount ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    ...(existing?.lastUsedAt ? { lastUsedAt: existing.lastUsedAt } : {}),
  };
  return { template };
}

/** Filters templates by space-separated search terms across name, description, tags, folder, and prompt. */
export function filterTaskTemplates(list: TaskTemplate[], query: string): TaskTemplate[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((t) => {
    const hay = `${t.name} ${t.description ?? ''} ${(t.tags ?? []).join(' ')} ${t.cwd ?? ''} ${t.prompt}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Sorts templates: most used / most recently used first, then recently updated, then A-Z. */
export function sortTaskTemplates(list: TaskTemplate[]): TaskTemplate[] {
  return [...list].sort(
    (a, b) =>
      (b.useCount - a.useCount) ||
      ((b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)) ||
      (b.updatedAt - a.updatedAt) ||
      a.name.localeCompare(b.name),
  );
}

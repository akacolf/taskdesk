// The AI clean-up of a transcript through a model the person already set up (like T3 Code: any text model of their
// providers): Claude (a small call on their Claude login), or an Anthropic-compatible endpoint (OpenRouter, Ollama,
// LM Studio, a custom endpoint) asked directly. Codex, Antigravity and ACP agents are whole agents, not a quick call,
// so they are not offered.
import { KINDS, listProviders, readKeyFor, type Provider } from '../providers.ts';
import { defaultProvider } from '../modelready.ts';
import { openModel } from '../openmodels.ts';

const QUICK_KINDS = new Set(['claude', 'openrouter', 'ollama', 'lmstudio', 'anthropic']);

/** The providers (and their models) the clean-up can use. */
export function cleanupChoices(): { provider: string; name: string; kind: string; models: string[] }[] {
  return listProviders()
    .filter((p) => QUICK_KINDS.has(p.kind))
    .map((p) => ({ provider: p.id, name: p.name, kind: p.kind, models: p.kind === 'claude' ? ['sonnet', 'haiku'] : p.models.filter(Boolean) }));
}

async function anthropicCompatible(p: Provider, model: string, system: string, text: string, person: string | null | undefined, maxTokens: number): Promise<string> {
  const base = (p.baseUrl || KINDS[p.kind as keyof typeof KINDS]?.baseUrl || '').replace(/\/+$/, '').replace(/\/v1$/i, '');
  if (!base) throw new Error(`${p.name} has no address`);
  const key = p.key ? readKeyFor(p.key, person ?? null) : null;
  const res = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...(key ? { authorization: `Bearer ${key}`, 'x-api-key': key } : {}) },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0, system, messages: [{ role: 'user', content: `<transcript>\n${text}\n</transcript>` }] }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${p.name} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const body = (await res.json()) as { content?: { type: string; text?: string }[] };
  return (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

/** The clean-up's model when the person picked none: a cheap model of their main provider (the default for new tasks,
 *  `defaultProvider`): Sonnet on Claude, the cheap open model on OpenRouter, the chosen model of a local or custom
 *  endpoint. null: the main provider has no quick call (Codex, Antigravity), then the older automatic path runs. */
export function mainCleanupModel(person: string | null | undefined, providers: Provider[] = listProviders(), cheapOpen = () => openModel('cheap')): { provider: string; model: string } | null {
  const use = defaultProvider(person ?? null, providers);
  const p = providers.find((x) => x.id === use.provider);
  if (!p || !QUICK_KINDS.has(p.kind)) return null;
  if (p.kind === 'claude') return { provider: p.id, model: 'sonnet' };
  if (p.kind === 'openrouter') return { provider: p.id, model: cheapOpen() };
  const model = use.model || p.models.find(Boolean);
  return model ? { provider: p.id, model } : null;
}

/** One clean-up through the chosen provider and model. Throws when it cannot run (the caller keeps the raw text). */
export async function providerCleanup(choice: { provider: string; model: string }, system: string, text: string, person: string | null | undefined): Promise<string> {
  const p = listProviders().find((x) => x.id === choice.provider);
  if (!p || !QUICK_KINDS.has(p.kind)) throw new Error('The clean-up model is not set up any more');
  const maxTokens = Math.min(4096, Math.round(text.length / 2) + 128);
  let out: string;
  if (p.kind === 'claude') {
    // Imported here: runner.ts imports this module's callers.
    const { askSmall } = await import('../runner.ts');
    out = await askSmall(system, `<transcript>\n${text}\n</transcript>`, undefined, { model: choice.model || 'sonnet' });
  } else out = await anthropicCompatible(p, choice.model || p.models.find(Boolean) || '', system, text, person, maxTokens);
  return out.replace(/<\/?transcript>/g, '').trim();
}

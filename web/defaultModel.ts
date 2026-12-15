// Pure helpers for the default model cache and NewSession's model resolution (tested in defaultModel.test.ts).
import type { Model, ProviderKind, ProviderStatus } from './api.ts';
import { t } from './i18n.ts';
import { agentIdOf, providerOf } from './provideraccount.ts';

export type ModelPick = { provider: string; model: string };

/** "Automatic" (server/modelroute.ts): Taskdesk picks a subscription and its strong or fast model per task. */
export const AUTO_PICK: ModelPick = { provider: 'auto', model: 'auto' };
export const isAutoPick = (p: ModelPick | null | undefined): boolean => !!p && (p.provider === 'auto' || p.model === 'auto');

/** Tiny localStorage snapshot of the person's last known default model, so cold loads never flash "Automatic". */
export type SavedDefault = {
  use: ModelPick;
  modelLabel?: string;
  providerName?: string;
  providerKind?: ProviderKind;
};

const KINDS: ReadonlySet<string> = new Set<ProviderKind>(['claude', 'openrouter', 'codex', 'antigravity', 'acp', 'ollama', 'lmstudio', 'anthropic']);

export function parseSavedDefault(raw: string | null): SavedDefault | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const u = o.use as Record<string, unknown> | undefined;
    if (!u || typeof u !== 'object' || typeof u.provider !== 'string' || typeof u.model !== 'string' || !u.provider) return null;
    return {
      use: { provider: u.provider, model: u.model },
      ...(typeof o.modelLabel === 'string' && o.modelLabel ? { modelLabel: o.modelLabel } : {}),
      ...(typeof o.providerName === 'string' && o.providerName ? { providerName: o.providerName } : {}),
      ...(typeof o.providerKind === 'string' && KINDS.has(o.providerKind) ? { providerKind: o.providerKind as ProviderKind } : {}),
    };
  } catch {
    return null;
  }
}

export function serializeSavedDefault(
  use: ModelPick,
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name' | 'kind' | 'accountIds'>[],
  prev?: SavedDefault | null,
): SavedDefault {
  if (isAutoPick(use)) return { use: AUTO_PICK };
  const prov = providerOf(use.provider, providers);
  const pid = prov?.id ?? (use.provider || 'claude');
  const m = models.find((x) => x.provider === pid && x.id === use.model);
  const sameModel = prev && prev.use.provider === use.provider && prev.use.model === use.model;
  const sameProv = prev && prev.use.provider === use.provider;
  const modelLabel = m?.label ?? (sameModel ? prev.modelLabel : undefined);
  const providerName = prov?.name ?? (sameProv ? prev.providerName : undefined);
  const providerKind = prov?.kind ?? (sameProv ? prev.providerKind : undefined);
  return {
    use: { provider: use.provider, model: use.model },
    ...(modelLabel ? { modelLabel } : {}),
    ...(providerName ? { providerName } : {}),
    ...(providerKind ? { providerKind } : {}),
  };
}

/** "Opus 5.5", "qwen3-coder · OpenRouter": what a task runs on, short. Falls back to `saved` before lists load. */
export function formatModelName(
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name' | 'accountIds'>[],
  p: ModelPick,
  saved?: SavedDefault | null,
): string {
  if (isAutoPick(p)) return t('Automatic');
  // A task on one of an agent's accounts (`codex-3`) reads as its agent ("GPT-5 · OpenAI Codex"; provideraccount.ts).
  const prov = providerOf(p.provider, providers);
  const pid = prov?.id ?? (p.provider || 'claude');
  const m = models.find((x) => x.provider === pid && x.id === p.model);
  const savedLabel = !m && saved && saved.use.provider === pid && saved.use.model === p.model ? saved.modelLabel : undefined;
  const savedProv = !prov && saved && saved.use.provider === pid ? saved.providerName : undefined;
  const raw = m?.label ?? savedLabel ?? (p.model || t('Default model'));
  const name = raw.includes('/') ? raw.split('/').slice(1).join('/') : raw;
  return pid === 'claude' ? name : `${name} · ${prov?.name ?? savedProv ?? p.provider}`;
}

/** Effective model for NewSession: explicit pick wins, else default; incognito constrains to providers with a box
 *  (`incognitoOk`, the provider's caps.incognito; Claude by default). When the pick cannot run there, the task takes the
 *  first provider of the normal order (`ready`: the set-up providers in the app's order, Claude first) that can, on its
 *  default model (Claude: Automatic); with none of them, Automatic. Null while unknown. */
export function resolveSessionModel(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk: (provider: string) => boolean = (p) => p === 'claude', ready: string[] = ['claude']): ModelPick | null {
  const base = picked ?? defaultModel;
  if (!base) return null;
  if (incognito && base.provider !== 'claude' && !isAutoPick(base) && !incognitoOk(base.provider)) return fallbackPick(ready, incognitoOk);
  return base;
}

/** The first provider of the normal order that `ok` allows, on its default model (Claude: Automatic). None: Automatic. */
export function fallbackPick(ready: string[], ok: (provider: string) => boolean): ModelPick {
  const id = ready.find((p) => p === 'claude' || ok(p));
  return !id || id === 'claude' ? AUTO_PICK : { provider: id, model: '' };
}

/** Fields for POST /api/tasks: when neither picked nor loaded yet, omit provider/model so the server uses getSettings().use. */
export function createModelFields(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk?: (provider: string) => boolean, ready?: string[]): { model: string; provider?: string } {
  const m = resolveSessionModel(picked, defaultModel, incognito, incognitoOk, ready);
  if (!m) return { model: '' };
  if (incognito) return { model: m.model, provider: isAutoPick(m) ? 'auto' : m.provider || 'claude' };
  return { model: m.model, provider: m.provider };
}

type FallbackProvider = Pick<ProviderStatus, 'id' | 'kind' | 'name' | 'ready' | 'status' | 'baseUrl' | 'limitedUntil' | 'usage' | 'caps'> & { accountIds?: string[] };

const providerExhausted = (p: FallbackProvider, now: number) =>
  (!!p.limitedUntil && p.limitedUntil > now) || !!p.usage?.some((u) => u.pct >= 100 && (!u.resetsAt || u.resetsAt > now));

const isCreditProvider = (p: FallbackProvider) =>
  p.kind === 'openrouter' || p.kind === 'anthropic' || (p.kind === 'codex' && (!!p.baseUrl || /^OpenAI API key\b/i.test(p.status)));

const LOCAL_URL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;

/** Whether `p` can run on another place (paired computer or SSH machine), as `elsewhereProblem` on the server: its
 *  engine's caps (server/engines.ts) say so, and it does not listen on an address of this machine only. */
const runsElsewhere = (p: FallbackProvider) => !!p.caps?.elsewhere && !(p.baseUrl && LOCAL_URL.test(p.baseUrl.trim()));

/** Ready, non-exhausted resetting/flat-rate providers other than Claude and `current` (Codex plan, Antigravity, local). */
export function freeFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now(), away = false): FallbackProvider[] {
  // A task on one of an agent's accounts (`codex-3`) is on that agent: it is never offered to itself.
  const cur = agentIdOf(current, providers);
  const rank = (k: ProviderKind) => (k === 'codex' ? 0 : k === 'antigravity' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.kind !== 'claude' && p.ready && !providerExhausted(p, now) && !isCreditProvider(p) && (!away || runsElsewhere(p)))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Ready, non-limited pay-per-use providers the person can click to continue a limited task.
 * Only offered once no resetting/flat-rate fallback (Codex plan, Antigravity, local) is available. */
export function creditFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now(), away = false): FallbackProvider[] {
  if (freeFallbacks(providers, current, now, away).length > 0) return [];
  // A task on one of an agent's accounts (`codex-3`) is on that agent: it is never offered to itself.
  const cur = agentIdOf(current, providers);
  const rank = (k: ProviderKind) => (k === 'openrouter' ? 0 : k === 'anthropic' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.ready && !providerExhausted(p, now) && isCreditProvider(p) && (!away || runsElsewhere(p)))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Short credit balance from a provider status string ("Key works · $49.76 left" → "$49.76 left"). */
export function creditBalance(status: string): string | null {
  return status.match(/\$\d[\d,.]*\s+left\b/i)?.[0] ?? null;
}

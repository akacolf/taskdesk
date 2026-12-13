// Export Settings › Usage and costs (Usage.tsx) as RFC 4180 CSV or JSON.
// Pure, tested in usageexport.test.ts.
import type { UsageSummary } from './api.ts';

/** Custom event App dispatches from ⌘K to trigger an export on the open Usage page. */
export const USAGE_EXPORT_EVENT = 'taskdesk:usage-export';

const FORMULA_START = /^[=+\-@\t\r]/;
const PURE_NUMBER = /^-?\d+(?:\.\d+)?$/;

/** Escape one CSV cell per RFC 4180, neutralizing spreadsheet formula prefixes on non-numeric strings. */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value);
  const safe = typeof value === 'string' && FORMULA_START.test(raw) && !PURE_NUMBER.test(raw.trim()) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const row = (cells: (string | number | null | undefined)[]) => cells.map(csvCell).join(',');
const usd = (x: number) => Number(x.toFixed(4));
const pct = (x: number) => Number((x * 100).toFixed(2));

/** Safe filename for a usage export, e.g. `taskdesk-usage-2026-12.csv` or `taskdesk-usage-14d.csv`. */
export function usageExportFileName(summary: Pick<UsageSummary, 'days'>, month: string | null, ext: 'csv' | 'json'): string {
  const period = month && /^\d{4}-\d{2}$/.test(month) ? month : `${summary.days}d`;
  return `taskdesk-usage-${period}.${ext}`;
}

/** Format a UsageSummary as a multi-section UTF-8 CSV (with BOM for Excel). */
export function usageToCsv(s: UsageSummary, opts?: { month?: string | null }): string {
  const period = opts?.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : `last-${s.days}-days`;
  const lines: string[] = [];

  lines.push(row(['Section', 'Summary']));
  lines.push(row(['period', 'scope', 'days', 'list_price_usd', 'actually_paid_usd', 'subscriptions_usd', 'per_use_usd', 'model_calls', 'tokens', 'cache_hit_pct', 'avg_context_tokens']));
  lines.push(row([
    period,
    s.scope,
    s.days,
    usd(s.total.cost),
    usd(s.total.paid),
    usd(s.total.subscriptions),
    usd(s.total.perUse),
    s.total.calls,
    s.total.tokens,
    pct(s.stats.cacheHit),
    Math.round(s.stats.avgContext),
  ]));

  const people = s.scope === 'all' && s.people.length > 1 ? s.people : [];
  lines.push('');
  lines.push(row(['Section', 'Daily']));
  lines.push(row(['day', 'list_price_usd', 'actually_paid_usd', ...people.map((p) => `${p.label} (usd)`)]));
  for (const d of s.daily) {
    lines.push(row([d.day, usd(d.cost), usd(d.paid), ...people.map((p) => usd(d.byPerson[p.id] ?? 0))]));
  }

  if (s.top.length) {
    lines.push('');
    lines.push(row(['Section', 'Top tasks']));
    lines.push(row(['task_id', 'title', 'person', 'category', 'model', 'list_price_usd', 'calls', 'avg_context_tokens', 'cache_hit_pct', 'reason']));
    for (const t of s.top) {
      const personLabel = t.person ? (s.people.find((p) => p.id === t.person)?.label ?? t.person) : '';
      lines.push(row([t.id, t.title, personLabel, t.category, t.model, usd(t.cost), t.calls, Math.round(t.avgContext), pct(t.cacheHit), t.why]));
    }
  }

  if (s.models.length) {
    lines.push('');
    lines.push(row(['Section', 'Models']));
    lines.push(row(['model', 'list_price_usd', 'share_pct', 'calls']));
    for (const m of s.models) {
      lines.push(row([m.label, usd(m.cost), pct(m.share), m.calls]));
    }
  }

  if (s.paid.length) {
    lines.push('');
    lines.push(row(['Section', 'Pay-per-use']));
    lines.push(row(['model', 'paid_usd', 'share_pct', 'calls']));
    for (const p of s.paid) {
      lines.push(row([p.label, usd(p.cost), pct(p.share), p.calls]));
    }
  }

  if (s.fees.length) {
    lines.push('');
    lines.push(row(['Section', 'Subscriptions']));
    lines.push(row(['account', 'vendor', 'plan', 'monthly_usd', 'period_usd', 'source']));
    for (const f of s.fees) {
      lines.push(row([f.label, f.vendor ?? 'claude', f.planName ?? f.plan ?? '', f.monthly ?? '', usd(f.inPeriod), f.source ?? '']));
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Format a UsageSummary as clean indented JSON with export metadata. */
export function usageToJson(s: UsageSummary, opts?: { month?: string | null; exportedAt?: string }): string {
  const period = opts?.month && /^\d{4}-\d{2}$/.test(opts.month) ? { month: opts.month, days: s.days } : { days: s.days };
  return `${JSON.stringify({ exportedAt: opts?.exportedAt ?? new Date().toISOString(), period, ...s }, null, 2)}\n`;
}

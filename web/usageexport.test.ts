import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UsageSummary } from './api.ts';
import { csvCell, usageExportFileName, usageToCsv, usageToJson } from './usageexport.ts';

function sampleSummary(overrides: Partial<UsageSummary> = {}): UsageSummary {
  return {
    from: 1700000000000,
    to: 1701209600000,
    days: 14,
    scope: 'all',
    total: { cost: 123.4567, paid: 95.5, perUse: 15.5, subscriptions: 80, calls: 420, tokens: 9_800_000 },
    fees: [
      { id: 'acct-1', vendor: 'claude', label: 'alice@example.com', plan: 'max_5x', planName: 'Max 5x', source: 'api', monthly: 100, inPeriod: 46.6667 },
    ],
    feesEditable: true,
    plans: {
      claude: { fetched: 1701200000000, source: 'claude.com', error: null, list: [] },
      openai: { fetched: 1701200000000, source: 'openai.com', error: null, list: [] },
      google: { fetched: 1701200000000, source: 'one.google.com', error: null, list: [] },
    },
    paid: [{ id: 'openrouter/sonnet', label: 'Sonnet (OpenRouter)', cost: 15.5, share: 1, calls: 40 }],
    prices: { fetched: 1701200000000, source: 'openrouter' },
    people: [
      { id: 'alice', label: 'Alice', cost: 80, share: 0.648, calls: 260 },
      { id: 'bob', label: 'Bob', cost: 43.4567, share: 0.352, calls: 160 },
    ],
    kinds: [],
    categories: [],
    models: [{ id: 'claude-sonnet-4', label: 'Claude Sonnet 4', cost: 123.4567, share: 1, calls: 420 }],
    daily: [
      { day: '2026-12-01', cost: 60.5, paid: 45.25, byPerson: { alice: 40, bob: 20.5 } },
      { day: '2026-12-02', cost: 62.9567, paid: 50.25, byPerson: { alice: 40, bob: 22.9567 } },
    ],
    top: [
      { id: 'task-1', title: '=HYPERLINK("https://example.com","click"), "fix"', person: 'alice', category: 'coding', cost: 50.25, calls: 120, model: 'Claude Sonnet 4', avgContext: 84200, cacheHit: 0.873, why: 'long session' },
    ],
    stats: {
      cacheHit: 0.85,
      over400k: 0.1,
      over400kCalls: 0.05,
      opusShare: 0.25,
      avgContext: 92345.6,
      contexts: [],
      parts: { input: 10, output: 20, cacheRead: 70, cacheWrite: 23.4567 },
      night: 0.04,
    },
    change: null,
    unsorted: 0,
    classifying: false,
    ...overrides,
  };
}

test('csvCell escapes quotes/commas/newlines and neutralizes formula prefixes', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(csvCell('@alert'), "'@alert");
  assert.equal(csvCell('-42.5'), '-42.5');
  assert.equal(csvCell(-42.5), '-42.5');
  assert.equal(csvCell(null), '');
});

test('usageExportFileName picks calendar month or day span', () => {
  assert.equal(usageExportFileName({ days: 31 }, '2026-12', 'csv'), 'taskdesk-usage-2026-12.csv');
  assert.equal(usageExportFileName({ days: 14 }, null, 'json'), 'taskdesk-usage-14d.json');
  assert.equal(usageExportFileName({ days: 7 }, 'invalid', 'csv'), 'taskdesk-usage-7d.csv');
});

test('usageToCsv includes BOM, summary, per-person daily columns, top tasks with formula neutralization, models, pay-per-use, and subscriptions', () => {
  const csv = usageToCsv(sampleSummary(), { month: '2026-12' });
  assert.ok(csv.startsWith('\uFEFFSection,Summary\r\n'));
  assert.ok(csv.includes('2026-12,all,14,123.4567,95.5,80,15.5,420,9800000,85,92346\r\n'));
  assert.ok(csv.includes('day,list_price_usd,actually_paid_usd,Alice (usd),Bob (usd)\r\n'));
  assert.ok(csv.includes('2026-12-01,60.5,45.25,40,20.5\r\n'));
  // Formula-injected task title is neutralized with leading apostrophe and quoted cleanly.
  assert.ok(csv.includes('task-1,"\'=HYPERLINK(""https://example.com"",""click""), ""fix""",Alice,coding,Claude Sonnet 4,50.25,120,84200,87.3,long session\r\n'));
  assert.ok(csv.includes('Section,Pay-per-use\r\n'));
  assert.ok(csv.includes('Section,Subscriptions\r\n'));
});

test('usageToJson outputs valid JSON with period metadata', () => {
  const raw = usageToJson(sampleSummary(), { month: null, exportedAt: '2026-12-13T12:00:00.000Z' });
  const parsed = JSON.parse(raw);
  assert.equal(parsed.exportedAt, '2026-12-13T12:00:00.000Z');
  assert.deepEqual(parsed.period, { days: 14 });
  assert.equal(parsed.total.calls, 420);
});

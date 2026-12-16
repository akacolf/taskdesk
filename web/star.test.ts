import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DISMISSED_KEY, SENT_KEY, countSend, markDismissed } from './star.ts';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('asks only after more than five messages', () => {
  const s = mem();
  const got = Array.from({ length: 7 }, () => countSend(s));
  assert.deepEqual(got, [false, false, false, false, false, true, true]);
  assert.equal(s.m.get(SENT_KEY), '7');
});

test('never asks again once closed', () => {
  const s = mem();
  for (let i = 0; i < 6; i++) countSend(s);
  markDismissed(s);
  assert.equal(s.m.get(DISMISSED_KEY), '1');
  assert.equal(countSend(s), false);
});

test('storage that throws never asks', () => {
  const bad = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(countSend(bad), false);
});

test('the card sits at the foot of the sidebar, above the account row, not fixed over the page (#1196)', () => {
  const app = readFileSync(fileURLToPath(new URL('./App.tsx', import.meta.url)), 'utf8');
  assert.equal(app.split('<StarPrompt').length - 1, 1, 'one StarPrompt');
  const at = app.indexOf('<StarPrompt');
  assert.ok(app.lastIndexOf('className="side-bottom"', at) > app.lastIndexOf('</aside>', at), 'inside the sidebar\'s bottom area');
  assert.ok(at < app.indexOf('className="side-foot"', app.lastIndexOf('className="side-bottom"', at)), 'above the account row');
  const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');
  const card = css.match(/^\.star-card \{[^}]*\}/m)?.[0] ?? '';
  assert.ok(card, '.star-card rule');
  assert.doesNotMatch(card, /position:\s*fixed/, 'not fixed over the page');
});

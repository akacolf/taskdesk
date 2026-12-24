// The phone apps' keyboard shortcuts (web/phonekeys.cases.json): the same actions, labels and keys as the web's keymap,
// and the reference for the cases the iPhone (PhoneKeysTests.swift) and Android (PhoneKeysTest.kt) apps run too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cases from './phonekeys.cases.json' with { type: 'json' };
import { KEYMAP } from './keymap.data.ts';
import { HINTS, OFF_KEY, onKey, onMouse, type HintId } from './keyhints.ts';

type Entry = { id: string; label: string; keys: string[]; why?: string };
const KEYS = cases.keys as Entry[];

/** The rule both phones implement: the action of a key press; a key without ⌘ never while typing. */
function match(press: string, typing: boolean): string | null {
  if (typing && !press.startsWith('⌘')) return null;
  return KEYS.find((k) => k.keys.includes(press))?.id ?? null;
}

/** J/K: the next or previous task of the list; nothing open (or gone from the list): the first; at an end: nothing. */
function step(list: string[], open: string | null, by: number): string | null {
  if (!list.length) return null;
  const i = open == null ? -1 : list.indexOf(open);
  if (i < 0) return list[0];
  return list[i + by] ?? null;
}

test('phone keys: each is an action of the web keymap with its label', () => {
  for (const k of KEYS) {
    const a = KEYMAP.find((x) => x.id === k.id);
    assert.ok(a, `${k.id} is in web/keymap.data.ts`);
    assert.equal(k.label, a.label, k.id);
  }
});

test("phone keys: the web's keys, or a reason where they differ", () => {
  for (const k of KEYS) {
    const a = KEYMAP.find((x) => x.id === k.id)!;
    // A range the web shows as fixed text ("1 – 9"): its first and last key.
    const web = a.fixed ? [] : a.keys;
    const same = a.fixed ? a.fixed.startsWith(k.keys[0]) && a.fixed.endsWith(k.keys[k.keys.length - 1]) : k.keys.every((x) => web.includes(x));
    assert.ok(same || k.why, `${k.id}: ${k.keys.join(' ')} is not the web's ${a.fixed ?? web.join(' ')}, and no why`);
  }
});

test('phone keys: one key press is one action', () => {
  const all = KEYS.flatMap((k) => k.keys);
  assert.equal(new Set(all).size, all.length);
});

test('phone keys: the press cases', () => {
  for (const c of cases.press) assert.equal(match(c.press, c.typing), c.expect, `${c.press} typing=${c.typing}`);
});

test('phone keys: the J/K cases', () => {
  for (const c of cases.step) assert.equal(step(c.list, c.open, c.by), c.expect, JSON.stringify(c));
});

/** A key event the web counts for a hint (keyhints.ts HINTS[id].used). */
const KEY_OF: Partial<Record<HintId, { key: string; code?: string }>> = { archive: { key: 'e' }, later: { key: 'h' }, new: { key: 'c' }, option: { key: '1' }, undo: { key: 'z' } };

test("phone keys: the shortcut hints follow the web's rules (keyhints.ts)", () => {
  for (const c of cases.hints as { name: string; off?: boolean; steps: { tap?: string; key?: string; at?: number; shows?: boolean }[] }[]) {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    if (c.off) s.setItem(OFF_KEY, '0');
    for (const st of c.steps) {
      if (st.key) {
        const ev = KEY_OF[st.key as HintId]!;
        onKey(s, { ...ev, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false });
      } else {
        assert.ok(st.tap! in HINTS, st.tap);
        assert.equal(onMouse(s, st.tap as HintId, st.at), st.shows, `${c.name}: ${st.tap} at ${st.at}`);
      }
    }
  }
});

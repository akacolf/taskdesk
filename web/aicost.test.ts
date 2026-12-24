import assert from 'node:assert/strict';
import { test } from 'node:test';
import { money } from './aicost.ts';

const nb = (s: string) => s.replace(/ /g, ' ');

test('money follows the UI language', async () => {
  const { setLang } = await import('./i18n.ts');
  setLang('de');
  try {
    assert.equal(nb(money(12.5)), '12,50 $');
    assert.equal(nb(money(1234.56)), '1.235 $');
    assert.equal(nb(money(3)), '3 $');
  } finally {
    setLang('en');
  }
});

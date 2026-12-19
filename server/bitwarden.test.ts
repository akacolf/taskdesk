// A Bitwarden item's title (bitwarden.ts parseItems) at its 120-character limit, never split through an emoji.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { parseItems } = await import('./bitwarden.ts');

const names = { folders: [], collections: [], organizations: [] };
const page = (name: string) =>
  JSON.stringify([{ id: '01234567-89ab-cdef-0123-456789abcdef', type: 1, name, login: { uris: [{ uri: 'https://example.com/login' }] } }]);

test('a Bitwarden item title cut at 120 keeps a whole emoji', () => {
  assert.equal(parseItems(page(`${'a'.repeat(119)}📅x`), '*', names)[0].title, 'a'.repeat(119));
  assert.equal(parseItems(page('Work login'), '*', names)[0].title, 'Work login');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closePageForTerm, reopenPageForTerm } from './termsettings.ts';

test('a full-screen Settings page closes for the sign-in terminal and comes back, never over one opened meanwhile', () => {
  assert.equal(closePageForTerm('connector-github', false), 'connector-github');
  assert.equal(closePageForTerm('connector-github', true), null, 'beside the chat the page stays');
  assert.equal(reopenPageForTerm('connector-github', false), 'connector-github');
  assert.equal(reopenPageForTerm('connector-github', true), null);
});

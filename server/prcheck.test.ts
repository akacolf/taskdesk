import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseState, prRefs } from './prcheck.ts';
import { notDoneWhilePrOpen } from './prompts.ts';

test('the PRs a done report names: from summary and links, each once, nothing that walks elsewhere', () => {
  const refs = prRefs([
    'PR #1121 is open: https://github.com/acme/backend/pull/1121 and CI is green.',
    'https://github.com/acme/backend/pull/1121',
    'https://github.com/acme/web/pull/7/files',
    'https://github.com/acme/web/issues/8',
    'HTTPS://GITHUB.COM/Acme/Backend/pull/1121',
    'http://github.com/acme/cli/pull/42',
    'https://github.com/../x/pull/9',
  ]);
  assert.deepEqual(refs, [
    { repo: 'acme/backend', num: 1121, url: 'https://github.com/acme/backend/pull/1121' },
    { repo: 'acme/web', num: 7, url: 'https://github.com/acme/web/pull/7' },
    { repo: 'acme/cli', num: 42, url: 'https://github.com/acme/cli/pull/42' },
  ]);
  assert.deepEqual(prRefs(['No PR here.']), []);
  assert.equal(prRefs([Array.from({ length: 9 }, (_, i) => `https://github.com/a/b/pull/${i + 1}`).join(' ')]).length, 5);
});

test('the state from gh: open or closed, anything else is unknown', () => {
  assert.equal(parseState('open\n'), 'open');
  assert.equal(parseState('closed'), 'closed');
  assert.equal(parseState(''), null);
  assert.equal(parseState('gh: Not Found (HTTP 404)'), null);
});

test('the answer while a PR is open names it and points to the merge or a question card', () => {
  const t = notDoneWhilePrOpen('Alice', ['https://github.com/acme/backend/pull/1121']);
  assert.match(t, /pull\/1121/);
  assert.match(t, /ask_user/);
  assert.match(t, /Archive/);
});

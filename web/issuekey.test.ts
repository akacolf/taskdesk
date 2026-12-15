import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitIssueKey } from './issuekey.ts';

test('splitIssueKey: the key at the start or end becomes a badge, the rest stays the title', () => {
  assert.deepEqual(splitIssueKey('LIN-39: rebase, merge and deploy'), { title: 'rebase, merge and deploy', key: 'LIN-39' });
  assert.deepEqual(splitIssueKey('[ENG-7] Fix login'), { title: 'Fix login', key: 'ENG-7' });
  assert.deepEqual(splitIssueKey('LIN-4 – new onboarding'), { title: 'new onboarding', key: 'LIN-4' });
  assert.deepEqual(splitIssueKey('Fix login (LIN-12)'), { title: 'Fix login', key: 'LIN-12' });
  assert.deepEqual(splitIssueKey('Look at LIN-3 and LIN-4'), { title: 'Look at LIN-3 and LIN-4' });
  assert.deepEqual(splitIssueKey('LIN-39'), { title: 'LIN-39' });
  assert.deepEqual(splitIssueKey('LIN-531 call tests without caller history'), { title: 'call tests without caller history', key: 'LIN-531' });
});

test('splitIssueKey: an encoding, a standard, a hash or a model name stays in the title', () => {
  assert.deepEqual(splitIssueKey('UTF-8 export breaks on Windows'), { title: 'UTF-8 export breaks on Windows' });
  assert.deepEqual(splitIssueKey('GPT-5 in the model picker'), { title: 'GPT-5 in the model picker' });
  assert.deepEqual(splitIssueKey('SHA-256: hash the backups'), { title: 'SHA-256: hash the backups' });
  assert.deepEqual(splitIssueKey('ISO-8601 dates in the CSV export'), { title: 'ISO-8601 dates in the CSV export' });
  assert.deepEqual(splitIssueKey('Read the CSV as text (UTF-8)'), { title: 'Read the CSV as text (UTF-8)' });
  assert.deepEqual(splitIssueKey('Fix login (GPT-12)'), { title: 'Fix login (GPT-12)' });
  // In square brackets at the start it is a key, whatever its letters.
  assert.deepEqual(splitIssueKey('[ISO-12] Fix login'), { title: 'Fix login', key: 'ISO-12' });
  // A team key that only starts like one of them is still a key.
  assert.deepEqual(splitIssueKey('UTFX-8 rework onboarding'), { title: 'rework onboarding', key: 'UTFX-8' });
});

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  cleanTaskTemplate,
  extractPlaceholders,
  filterTaskTemplates,
  renderTemplatePrompt,
  sortTaskTemplates,
  type TaskTemplate,
} from './tasktemplates.ts';

describe('task templates pure helpers', () => {
  test('extractPlaceholders finds unique {{variable}} names in order of first appearance', () => {
    const prompt = 'Review PR {{ pr_number }} in {{repo}} and check {{pr_number}} against {{ target branch }}.';
    assert.deepEqual(extractPlaceholders(prompt), ['pr_number', 'repo', 'target branch']);
    assert.deepEqual(extractPlaceholders('Plain prompt with no variables'), []);
  });

  test('renderTemplatePrompt substitutes provided values and leaves empty ones intact', () => {
    const prompt = 'Investigate {{service}} error in {{env}} for {{service}}.';
    assert.equal(
      renderTemplatePrompt(prompt, { service: 'billing', env: '' }),
      'Investigate billing error in {{env}} for billing.',
    );
    assert.equal(
      renderTemplatePrompt(prompt, { service: 'billing', env: 'prod' }),
      'Investigate billing error in prod for billing.',
    );
  });

  test('cleanTaskTemplate validates fields, normalizes tags, and preserves stats on edit', () => {
    const bad = cleanTaskTemplate({ name: '   ', prompt: 'hi' }, 't1', 100);
    assert.ok('error' in bad);
    const badPrompt = cleanTaskTemplate({ name: 'Review', prompt: '  ' }, 't1', 100);
    assert.ok('error' in badPrompt);

    const created = cleanTaskTemplate(
      {
        name: '  Weekly   Audit ',
        prompt: 'Check dependencies in {{repo}}',
        description: 'Run every Monday',
        cwd: ' ~/code/app ',
        tags: ['Security', 'Weekly!!', 'security', ''],
      },
      't1',
      1000,
    );
    assert.ok('template' in created);
    assert.equal(created.template.name, 'Weekly Audit');
    assert.equal(created.template.cwd, '~/code/app');
    assert.deepEqual(created.template.tags, ['security', 'weekly']);
    assert.equal(created.template.useCount, 0);

    const edited = cleanTaskTemplate(
      { name: 'Weekly Audit v2', prompt: 'Updated prompt' },
      't1',
      2000,
      { ...created.template, useCount: 5, lastUsedAt: 1500 },
    );
    assert.ok('template' in edited);
    assert.equal(edited.template.createdAt, 1000);
    assert.equal(edited.template.updatedAt, 2000);
    assert.equal(edited.template.useCount, 5);
    assert.equal(edited.template.lastUsedAt, 1500);
  });

  test('filterTaskTemplates and sortTaskTemplates match across fields and rank by usage', () => {
    const list: TaskTemplate[] = [
      { id: '1', name: 'Release notes', prompt: 'Draft changelog', tags: ['release'], useCount: 1, createdAt: 1, updatedAt: 10 },
      { id: '2', name: 'PR Review', prompt: 'Check edge cases', tags: ['code', 'review'], useCount: 5, createdAt: 1, updatedAt: 5, lastUsedAt: 50 },
      { id: '3', name: 'Triage Sentry', prompt: 'Inspect stack trace', description: 'Production alerts', useCount: 5, createdAt: 1, updatedAt: 20, lastUsedAt: 80 },
    ];
    assert.deepEqual(
      sortTaskTemplates(list).map((t) => t.id),
      ['3', '2', '1'],
    );
    assert.deepEqual(
      filterTaskTemplates(list, 'sentry alerts').map((t) => t.id),
      ['3'],
    );
    assert.deepEqual(
      filterTaskTemplates(list, 'review edge').map((t) => t.id),
      ['2'],
    );
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewTabName, TAB_NAME_MAX } from './previews.ts';

test('a Preview tab is named short, like a browser tab', () => {
  const n = (url: string, label = '') => previewTabName({ url, label });
  assert.equal(n('https://www.google.com/search?q=pizza'), 'Google');
  assert.equal(n('https://mail.google.com/'), 'Google');
  assert.equal(n('https://www.bbc.co.uk/news'), 'Bbc');
  assert.equal(n('https://example.org/docs'), 'Example');
  assert.equal(n('http://localhost:5173/'), 'localhost:5173');
  assert.equal(n('/preview/abc/report.html', 'report.html'), 'report');
  assert.equal(n('taskdesk://netshare/0123456789abcdef', 'Automatic mode per chat (test instance)'), 'Automatic mode per chat');
  assert.equal(n('taskdesk://netshare/0123456789abcdef'), 'Shared page');
  const long = n('/preview/abc/x.pdf', 'Taskdesk-Cloud-Status-2026-12-15.pdf');
  assert.equal(long.length, TAB_NAME_MAX);
  assert.ok(long.endsWith('…'));
});

test('a long Preview tab name is never cut through an emoji', () => {
  const half = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  // One label of emoji and the same one character later: the cut falls inside a pair in one of them.
  for (const lead of ['', 'x']) {
    const name = previewTabName({ url: '/preview/abc/x.html', label: lead + '📊'.repeat(20) });
    assert.doesNotMatch(name, half, `lead "${lead}"`);
    assert.ok(name.endsWith('…') && name.length <= TAB_NAME_MAX, name);
  }
  assert.equal(previewTabName({ url: '/preview/abc/x.html', label: 'Quarterly sales report 📊 final' }), 'Quarterly sales report…');
});

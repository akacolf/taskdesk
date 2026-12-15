import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localBrowserTabName, TAB_NAME_MAX } from './localbrowser.ts';

test('a Local browser tab is named short, like a browser tab', () => {
  const n = (url: string, label = '') => localBrowserTabName({ url, label });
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
  const name = localBrowserTabName({ url: '/local-browser/abc/x.html', label: '📊'.repeat(20) });
  assert.doesNotMatch(name, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

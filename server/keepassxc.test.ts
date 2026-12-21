import assert from 'node:assert/strict';
import test from 'node:test';
import { parseXml } from './keepassxc.ts';

test('parseXml: rejects lone surrogate references and ignores Object.prototype entity names', () => {
  const doc = parseXml('<r><a>&#xD800;&#55296;&#xDFFF;ok</a><b>&toString;&constructor;&amp;</b></r>');
  const r = doc.kids[0];
  assert.equal(r.kids[0].text, 'ok');
  assert.equal(r.kids[1].text, '&toString;&constructor;&');
});

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedExpr, check } from './licenses-check.mjs'

test('SPDX expressions', () => {
  assert.equal(allowedExpr('MIT'), true)
  assert.equal(allowedExpr('(MPL-2.0 OR Apache-2.0)'), true)
  assert.equal(allowedExpr('GPL-3.0 OR MIT'), true)
  assert.equal(allowedExpr('MIT AND GPL-3.0'), false)
  assert.equal(allowedExpr('AGPL-3.0'), false)
  assert.equal(allowedExpr('Unknown'), false)
  assert.equal(allowedExpr(''), false)
})

test('parenthesized SPDX AND/OR expressions and operator precedence', () => {
  assert.equal(allowedExpr('(GPL-3.0) AND (MIT OR Apache-2.0)'), false)
  assert.equal(allowedExpr('(MIT OR Apache-2.0) AND (GPL-3.0)'), false)
  assert.equal(allowedExpr('(MIT) AND (BSD-3-Clause)'), true)
  assert.equal(allowedExpr('(MIT AND ISC) OR (BSD-2-Clause AND Zlib)'), true)
  assert.equal(allowedExpr('(MIT AND GPL-3.0) OR (BSD-2-Clause AND Zlib)'), true)
  assert.equal(allowedExpr('(MIT AND GPL-3.0) OR (BSD-2-Clause AND AGPL-3.0)'), false)
  assert.equal(allowedExpr('MIT OR GPL-3.0 AND AGPL-3.0'), true)
  assert.equal(allowedExpr('((MIT))'), true)
})

test('malformed SPDX expressions are rejected', () => {
  assert.equal(allowedExpr('(MIT'), false)
  assert.equal(allowedExpr('MIT)'), false)
  assert.equal(allowedExpr('MIT OR'), false)
  assert.equal(allowedExpr('MIT AND'), false)
  assert.equal(allowedExpr('OR MIT'), false)
  assert.equal(allowedExpr('()'), false)
  assert.equal(allowedExpr('MIT OR ()'), false)
  assert.equal(allowedExpr('MIT OR (GPL-3.0'), false)
  assert.equal(allowedExpr('(MIT) (ISC)'), false)
})

test('copyleft and unknown licenses fail unless they are a reviewed exception', () => {
  const r = check({
    MIT: [{ name: 'a', versions: ['1.0.0'] }],
    'GPL-3.0': [{ name: 'libsignal', versions: ['6.0.0'] }, { name: 'other-gpl', versions: ['1.0.0'] }],
    'AGPL-3.0': [{ name: 'x', versions: ['1.0.0'] }],
    Unknown: [{ name: '@anthropic-ai/claude-agent-sdk-darwin-arm64', versions: ['0.3.0'] }, { name: 'mystery', versions: ['1.0.0'] }],
  })
  assert.deepEqual(r.problems.map((p) => p.name).sort(), ['mystery', 'other-gpl', 'x'])
  assert.deepEqual(r.excepted.map((p) => p.name).sort(), ['@anthropic-ai/claude-agent-sdk-darwin-arm64', 'libsignal'])
})

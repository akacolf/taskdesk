import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ago } from '../lib/status.mjs'

test('ago rounds hours before switching to days', () => {
  const now = Date.UTC(2026, 11, 21, 12, 0)
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString()

  assert.equal(ago(iso(0), now), 'just now')
  assert.equal(ago(iso(59), now), '59 min ago')
  assert.equal(ago(iso(60), now), '1 h ago')
  assert.equal(ago(iso(23 * 60 + 29), now), '23 h ago')
  assert.equal(ago(iso(23 * 60 + 30), now), '1 d ago')
  assert.equal(ago(iso(23 * 60 + 40), now), '1 d ago')
  assert.equal(ago(iso(48 * 60), now), '2 d ago')
  assert.equal(ago('not-a-date', now), 'unknown')
})

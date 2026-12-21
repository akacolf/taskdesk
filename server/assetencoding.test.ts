import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetEncodings } from './assetencoding.ts';

test('hashed assets prefer Brotli, support gzip and fall back to the original bytes', () => {
  assert.deepEqual(assetEncodings('gzip, deflate, br, zstd'), ['br', 'gzip']);
  assert.deepEqual(assetEncodings('GZip, br;q=0.4'), ['gzip', 'br']);
  assert.deepEqual(assetEncodings('gzip;q=0, *;q=1'), ['br']);
  assert.deepEqual(assetEncodings('gzip;q=0.5, *;q=0.8'), ['br']);
  assert.deepEqual(assetEncodings('br;q=0.2, gzip;q=0.4, *;q=0.8'), []);
  assert.deepEqual(assetEncodings('gzip;q=0.1, identity;q=1'), []);
  assert.deepEqual(assetEncodings('identity, br; q=0'), []);
  assert.deepEqual(assetEncodings(undefined), []);
});

test('malformed q values and extra parameters do not poison negotiation', () => {
  assert.deepEqual(assetEncodings('br, identity;q=invalid'), ['br']);
  assert.deepEqual(assetEncodings('gzip;q=0.5;ext=1, br;q=0.8'), ['br', 'gzip']);
  assert.deepEqual(assetEncodings('br;q=1.5, gzip;q=0.8'), ['gzip']);
  assert.deepEqual(assetEncodings('br;q=-1, gzip;q=0.8'), ['gzip']);
  assert.deepEqual(assetEncodings('br;q=, gzip;q=0.5'), ['gzip']);
});

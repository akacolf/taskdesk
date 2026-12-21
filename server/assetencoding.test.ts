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

test('malformed or out-of-range qvalues are ignored instead of breaking valid codings', () => {
  assert.deepEqual(assetEncodings('br, gzip, identity;q=invalid'), ['br', 'gzip']);
  assert.deepEqual(assetEncodings('gzip;q=0.8;ext=1'), ['gzip']);
  assert.deepEqual(assetEncodings('br;q=1.5, gzip;q=0.5'), ['gzip']);
  assert.deepEqual(assetEncodings('br;q=, gzip;q=0.5'), ['gzip']);
});

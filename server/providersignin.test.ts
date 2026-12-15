import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PASTE_CODE, followsSignIn, providerSignInOf } from './providersignin.ts';

const CODEX = '\x1b[2m$ codex login --device-auth\x1b[0m\r\n1. Open this link in your browser\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mABCD-12345\x1b[0m\r\n';
const AGY = 'https://accounts.google.com/o/oauth2/auth?state=demo\nOr, paste the authorization code here and press Enter:\n';

test("Codex: its device page and one-time code while it waits, then done", () => {
  assert.deepEqual(providerSignInOf('codex', '', null), { url: null, code: null, pasteCode: false, done: false, ok: false });
  assert.deepEqual(providerSignInOf('codex', CODEX, null), { url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345', pasteCode: false, done: false, ok: false });
  assert.deepEqual(providerSignInOf('codex', CODEX + 'Successfully logged in\r\n', 0), { url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345', pasteCode: false, done: true, ok: true });
});

test('Antigravity: Google’s page, and that it waits for the code Google shows; no code of its own', () => {
  const r = providerSignInOf('antigravity', AGY, null);
  assert.equal(r.url, 'https://accounts.google.com/o/oauth2/auth?state=demo');
  assert.equal(r.code, null);
  assert.equal(r.pasteCode, true);
  assert.equal(providerSignInOf('antigravity', AGY, 0).pasteCode, false, 'nothing waits once it ended');
});

test('a failure says its last line; a link of another host is never the page', () => {
  const r = providerSignInOf('codex', CODEX + '\x1b[31mError: device code expired\x1b[0m\r\n\r\n[exited with code 1]\r\n', 1);
  assert.equal(r.done, true);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'Error: device code expired');
  assert.equal(providerSignInOf('codex', 'Open https://auth.openai.com.example.org/codex/device\nEnter ABCD-12345\n', null).url, null);
  assert.equal(providerSignInOf('antigravity', 'https://accounts.google.com.example.org/x\npaste the authorization code here\n', null).url, null);
});

test('only Codex and Antigravity are followed; a pasted code is one printable word', () => {
  assert.equal(followsSignIn('codex'), true);
  assert.equal(followsSignIn('antigravity'), true);
  assert.equal(followsSignIn('acp'), false);
  assert.deepEqual(providerSignInOf('acp', CODEX, null), { url: null, code: null, pasteCode: false, done: false, ok: false });
  assert.equal(PASTE_CODE.test('4/0AbCd-efG_h'), true);
  for (const bad of ['', 'a b', 'x\ry', 'x\nrm -rf', '\x1b[2J', 'x'.repeat(513)]) assert.equal(PASTE_CODE.test(bad), false, JSON.stringify(bad));
});

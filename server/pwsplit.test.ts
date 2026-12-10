// Guided split after a password import into a free vault (#927): classifier, batch move, and route permissions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';
import { classifyItem, suggestProtected } from './pwsplit.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwsplit-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwsplit-sec-'));
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_BROWSER = 'off';
process.env.TASKDESK_RETRO = 'off';
process.env.TASKDESK_PASSWORD_SYNC = 'off';

const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(dir, 'people.json'), JSON.stringify({ people: [person('alice')] }));

const sl = await import('./sitelogins.ts');
const pw = await import('./pwstore.ts');
const { callApi } = await import('./tools.ts');

const P = 'alice';
const phone = createECDH('prime256v1');
phone.generateKeys();
sl.setPhoneKey(P, phone.getPublicKey().toString('base64'), undefined);

const asPerson = { person: P, actor: { kind: 'person' as const, person: P } };
const asAgent = { person: P, actor: { kind: 'agent' as const, taskId: 't1', person: P } };

test('classifyItem and suggestProtected: cards, banking, and shopping only; ordinary logins untouched', () => {
  assert.equal(classifyItem({ id: '1', kind: 'card', title: 'Visa', hosts: [] }), 'card');
  assert.equal(classifyItem({ id: '2', kind: 'login', title: 'PayPal', hosts: ['www.paypal.com'] }), 'banking');
  assert.equal(classifyItem({ id: '3', kind: 'login', title: 'Main', hosts: ['banking.ing.de'] }), 'banking');
  assert.equal(classifyItem({ id: '4', kind: 'login', title: 'My Local Credit Union', hosts: ['mycu.example.org'] }), 'banking');
  assert.equal(classifyItem({ id: '5', kind: 'login', title: 'Amazon', hosts: ['www.amazon.de'] }), 'shopping');
  assert.equal(classifyItem({ id: '6', kind: 'login', title: 'Zalando', hosts: ['zalando.co.uk'] }), 'shopping');
  assert.equal(classifyItem({ id: '7', kind: 'login', title: 'Sneaker Shop', hosts: ['kicks.example.com'], folder: 'Shopping' }), 'shopping');
  assert.equal(classifyItem({ id: '8', kind: 'login', title: 'GitHub', hosts: ['github.com'] }), null);
  assert.equal(classifyItem({ id: '9', kind: 'login', title: 'Linear', hosts: ['linear.app'] }), null);
  assert.equal(classifyItem({ id: '10', kind: 'note', title: 'Bank PIN note', hosts: [] }), null);

  const s = suggestProtected([
    { id: 's1', kind: 'login', title: 'Amazon', hosts: ['amazon.com'] },
    { id: 'b1', kind: 'login', title: 'Chase', hosts: ['chase.com'] },
    { id: 'c1', kind: 'card', title: 'Amex', hosts: [] },
    { id: 'o1', kind: 'login', title: 'GitHub', hosts: ['github.com'] },
  ]);
  assert.deepEqual(s.map((x) => [x.id, x.category]), [
    ['c1', 'card'],
    ['b1', 'banking'],
    ['s1', 'shopping'],
  ]);
});

test('moveItems moves selected items to a protected vault and removes them from the free vault', () => {
  const free = pw.createVault(P, { name: 'Imported', level: 'free' });
  const prot = pw.createVault(P, { name: 'Protected', level: 'approval' });
  const gh = pw.putItem(P, free.slug, { title: 'GitHub', urls: ['https://github.com'], username: 'a', password: ['p', '1'].join('-') });
  const bank = pw.putItem(P, free.slug, { title: 'Chase', urls: ['https://chase.com'], username: 'a', password: ['p', '2'].join('-') });
  const shop = pw.putItem(P, free.slug, { title: 'Amazon', urls: ['https://www.amazon.de'], username: 'a', password: ['p', '3'].join('-') });

  const sug = pw.splitSuggestionsOf(P, free.slug);
  assert.deepEqual(sug.map((x) => x.id), [bank.id, shop.id]);
  assert.deepEqual(pw.splitSuggestionsOf(P, prot.slug), []);

  const res = pw.moveItems(P, free.slug, [bank.id, shop.id, 'missing-id'], prot.slug);
  assert.deepEqual(res, { moved: 2, missing: 1 });
  // Moved items are completely gone from the free vault (not archived there) and now live in the protected vault.
  assert.deepEqual(pw.itemsOf(P, free.slug).map((i) => i.id), [gh.id]);
  assert.deepEqual(pw.itemsOf(P, prot.slug).map((i) => i.title), ['Amazon', 'Chase']);
  // Cannot move out of a protected vault on the server.
  assert.throws(() => pw.moveItems(P, prot.slug, [pw.itemsOf(P, prot.slug)[0].id], free.slug), /only opens on your phone or computer/);
});

test('POST /api/passwords/import suggests sensitive items; move-many is person-only and can create a protected vault', async () => {
  const free = pw.createVault(P, { name: 'All logins', level: 'free' });
  const csv = [
    'name,url,username,password',
    'GitHub,https://github.com,alice,pass-one',
    'PayPal,https://paypal.com,alice,pass-two',
    'Amazon,https://amazon.com,alice,pass-three',
  ].join('\n');
  const imp = await callApi(asPerson, 'POST', '/api/passwords/import', {
    slug: free.slug,
    fileName: 'chrome.csv',
    data: Buffer.from(csv).toString('base64'),
  });
  assert.equal(imp.status, 200);
  const suggestions = (imp.body as { suggestions: { id: string; title: string; category: string }[] }).suggestions;
  assert.deepEqual(suggestions.map((x) => [x.title, x.category]), [
    ['PayPal', 'banking'],
    ['Amazon', 'shopping'],
  ]);

  // Agents cannot move items or change levels.
  const denied = await callApi(asAgent, 'POST', '/api/passwords/move-many', {
    slug: free.slug,
    ids: suggestions.map((s) => s.id),
    newVault: { name: 'Banking', level: 'approval' },
  });
  assert.equal(denied.status, 403);

  // Person cannot create a "free" vault via move-many's newVault.
  const badLevel = await callApi(asPerson, 'POST', '/api/passwords/move-many', {
    slug: free.slug,
    ids: suggestions.map((s) => s.id),
    newVault: { name: 'Wrong', level: 'free' },
  });
  assert.equal(badLevel.status, 400);

  // Person creates a protected vault and moves all suggested items in one confirmed step.
  const ok = await callApi(asPerson, 'POST', '/api/passwords/move-many', {
    slug: free.slug,
    ids: suggestions.map((s) => s.id),
    newVault: { name: 'Banking & Shopping', level: 'approval' },
  });
  assert.equal(ok.status, 200);
  const body = ok.body as { moved: number; vault: { slug: string; name: string; level: string } };
  assert.equal(body.moved, 2);
  assert.equal(body.vault.level, 'approval');
  assert.deepEqual(pw.itemsOf(P, free.slug).map((i) => i.title), ['GitHub']);
  assert.deepEqual(pw.itemsOf(P, body.vault.slug).map((i) => i.title), ['Amazon', 'PayPal']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fixedbots-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });

const { fixedBotShown, isFixedBot } = await import('./fixedbots.ts');

const NOW = 1_800_000_000_000;
const base = { id: 'a1', owner: 'ana', listed: false, status: 'input', busy: false, pending: null, asking: false, remindAt: null, workflow: null } as const;

test('the assistant chat is a fixed Bot and shows only while it works or needs the person', () => {
  const wa = { ...base, channel: 'whatsapp' } as Parameters<typeof isFixedBot>[0];
  assert.equal(isFixedBot(wa, NOW), true);
  assert.equal(fixedBotShown(wa, NOW), false, 'idle');
  assert.equal(fixedBotShown({ ...wa, pending: 'reply' }, NOW), false, 'a reply read in WhatsApp');
  assert.equal(fixedBotShown({ ...wa, status: 'working', busy: true }, NOW), true, 'at work');
  assert.equal(fixedBotShown({ ...wa, pending: 'ask', asking: true }, NOW), true, 'a card');
});

test('an Inbox conversation is not a fixed Bot (only the manager of inbox.json is)', () => {
  const thread = { ...base, channel: 'inbox', status: 'working', busy: true } as Parameters<typeof isFixedBot>[0];
  assert.equal(isFixedBot(thread, NOW), false);
  assert.equal(fixedBotShown(thread, NOW), false);
});

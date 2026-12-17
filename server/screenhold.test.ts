// Drive my screen (screenhold.ts, #4552): only the person starts it, one chat at a time, the desktop app must be
// watching, the person's own input pauses it, and it ends with the turn. No Claude Code runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-screen-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });

const store = await import('./store.ts');
const sh = await import('./screenhold.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { INPUT_GRACE_MS, holdFile } = await import('../kit/lib/screenhold.mjs');

sh.startScreenHolds();

const chat = (title: string) => store.createTask({ prompt: title, cwd: dir, model: 'opus', title });
const screen = (id: string, body: Record<string, unknown>, ctx = LOCAL_CTX) => callApi(ctx, 'POST', `/api/tasks/${id}/screen`, body);
const fg = { x: 5, y: 5, scope: 'desktop' };
const acts = (id: string) => store.getEvents(id).flatMap((e) => (e.kind === 'activity' && e.act === 'screen' ? [e.text] : []));

test('an agent never starts, resumes or stops it; the person does', async () => {
  const t = chat('Show me');
  const agent = { ...LOCAL_CTX, via: t.id };
  assert.equal((await screen(t.id, { on: true }, agent)).status, 403);
  assert.equal(store.getTask(t.id)?.screen, undefined);
  const r = await screen(t.id, { on: true });
  assert.equal(r.status, 200);
  assert.ok(store.getTask(t.id)?.screen);
  assert.equal((await screen(t.id, { resume: true }, agent)).status, 403);
  assert.equal((await screen(t.id, { on: false }, agent)).status, 403);
  assert.ok(store.getTask(t.id)?.screen, 'still on');
  assert.equal((await screen(t.id, { on: false })).status, 200);
  assert.equal(store.getTask(t.id)?.screen, null);
  assert.match(acts(t.id)[0], /^Drive my screen on until \d\d:\d\d: the agent may use the pointer and keys while you watch$/);
  assert.equal(acts(t.id)[1], 'Drive my screen off');
});

test('one chat at a time: a new hold ends the other', async () => {
  const a = chat('A');
  const b = chat('B');
  await screen(a.id, { on: true });
  await screen(b.id, { on: true });
  assert.equal(store.getTask(a.id)?.screen, null);
  assert.ok(store.getTask(b.id)?.screen);
  assert.ok(acts(a.id).includes('Drive my screen moved to another chat'));
  await screen(b.id, { on: false });
});

test('foreground calls pass only while the desktop app watches; sensitive windows never', async () => {
  const t = chat('Drive');
  assert.equal(sh.holdDecision(null, t.id, 'click', fg), null, 'no hold: the background rule decides');
  await screen(t.id, { on: true });
  const d = sh.holdDecision(null, t.id, 'click', fg);
  assert.ok(d && !d.ok && /desktop app/.test(d.text), 'nobody watches yet');
  await screen(t.id, { watch: true, inputAgoMs: null });
  assert.equal(store.getTask(t.id)?.screen?.watched, true);
  assert.deepEqual(sh.holdDecision(null, t.id, 'click', fg), { ok: true });
  const s = sh.holdDecision(null, t.id, 'bring_to_front', { bundle_id: 'com.apple.systempreferences' });
  assert.ok(s && !s.ok && /system settings/.test(s.text));
  assert.equal(sh.holdDecision('someone-else', t.id, 'click', fg), null, "another person's call is not this hold's");
  // The hook on this computer reads the same hold.
  const file = JSON.parse(fs.readFileSync(holdFile(), 'utf8'));
  assert.ok(file.holds[t.id]);
  // The agent reads once that it may drive.
  assert.match(sh.takeHoldNote(t.id) ?? '', /lets this chat drive their screen/);
  assert.equal(sh.takeHoldNote(t.id), null);
  await screen(t.id, { on: false });
  assert.ok(!fs.existsSync(holdFile()), 'no hold, no file');
});

test("the person's own input pauses it; the agent's own does not; one click resumes", async () => {
  const t = chat('Pause');
  await screen(t.id, { on: true });
  const since = store.getTask(t.id)!.screen!.since;
  // Within the grace after the start: may be anything, not counted.
  sh.watchReport(null, 0, since + 100);
  assert.equal(store.getTask(t.id)?.screen?.paused, null);
  // During a call of the agent: its own.
  sh.callStart(t.id, since + 5_000);
  sh.watchReport(null, 0, since + 5_100);
  assert.equal(store.getTask(t.id)?.screen?.paused, null);
  sh.callEnd(t.id, since + 5_200);
  sh.watchReport(null, 0, since + 5_200 + INPUT_GRACE_MS - 100);
  assert.equal(store.getTask(t.id)?.screen?.paused, null, 'right after the call: its click');
  // Later, with no call: the person.
  const at = since + 5_200 + INPUT_GRACE_MS + 500;
  sh.watchReport(null, 0, at);
  assert.equal(store.getTask(t.id)?.screen?.paused, at);
  const d = sh.holdDecision(null, t.id, 'click', fg, at + 10);
  assert.ok(d && !d.ok && /took over/.test(d.text));
  assert.equal((await screen(t.id, { resume: true })).status, 200);
  assert.equal(store.getTask(t.id)?.screen?.paused, null);
  assert.deepEqual(acts(t.id).slice(1), ['Drive my screen paused: you took over', 'Drive my screen resumed']);
  await screen(t.id, { on: false });
});

test("the agent pointer: a desktop-scoped call tells the desktop app where it lands; the pointer leaving that spot is the person's", async () => {
  const t = chat('Pointer');
  const heard: Record<string, unknown>[] = [];
  const off = store.onChange((m) => {
    if ((m as { type?: string }).type === 'screen-pointer') heard.push(m as Record<string, unknown>);
  });
  sh.callStart(t.id, Date.now(), 'click', fg);
  assert.equal(heard.length, 0, 'no hold: nothing');
  // Started a while ago (the grace after the start is past for the route's report below).
  sh.startHold(store.getTask(t.id)!, Date.now() - 10_000);
  const since = store.getTask(t.id)!.screen!.since;
  sh.callStart(t.id, since + 5_000, 'click', fg);
  sh.callStart(t.id, since + 5_000, 'click', { x: 1, y: 1, window_id: 3 });
  sh.callStart(t.id, since + 5_000, 'type_text', { text: 'hi', scope: 'desktop' });
  assert.deepEqual(heard, [{ type: 'screen-pointer', taskId: t.id, x: 5, y: 5, act: 'click' }], 'only the desktop-scoped pointer call, live only');
  assert.equal('pointer' in store.getTask(t.id)!.screen!, false, 'never on the task');
  for (let i = 0; i < 3; i++) sh.callEnd(t.id, since + 5_200);
  // Right after the call: plain input may be its own, the pointer leaving its spot is the person.
  sh.watchReport(null, 0, since + 5_400);
  assert.equal(store.getTask(t.id)?.screen?.paused, null);
  sh.watchReport(null, 0, since + 5_400, true);
  assert.equal(store.getTask(t.id)?.screen?.paused, since + 5_400);
  // The route passes `away` on (right after a call of the agent, where plain input would not count).
  assert.equal((await screen(t.id, { resume: true })).status, 200);
  sh.callStart(t.id);
  sh.callEnd(t.id);
  assert.equal((await screen(t.id, { watch: true, inputAgoMs: 0 })).status, 200);
  assert.equal(store.getTask(t.id)?.screen?.paused, null, 'plain input right after the call');
  assert.equal((await screen(t.id, { watch: true, inputAgoMs: 0, away: true })).status, 200);
  assert.ok(store.getTask(t.id)?.screen?.paused, 'paused through the route');
  off();
  await screen(t.id, { on: false });
});

test('it ends with the turn, when the chat waits for the person, and at its time', async () => {
  const t = chat('Turn');
  await screen(t.id, { on: true });
  store.updateTask(t.id, { busy: true });
  await Promise.resolve();
  assert.ok(store.getTask(t.id)?.screen, 'the turn runs');
  store.updateTask(t.id, { busy: false });
  await new Promise<void>((r) => queueMicrotask(r));
  assert.equal(store.getTask(t.id)?.screen, null);
  assert.ok(acts(t.id).includes('Drive my screen ended with the turn'));

  const w = chat('Waits');
  await screen(w.id, { on: true });
  store.updateTask(w.id, { asking: true });
  await new Promise<void>((r) => queueMicrotask(r));
  assert.equal(store.getTask(w.id)?.screen, null);

  const c = chat('Card open at start');
  store.updateTask(c.id, { asking: true });
  await screen(c.id, { on: true });
  assert.equal(sh.endsBy(store.getTask(c.id)!), null, 'a card that was open already does not end it');

  const e = chat('Time');
  await screen(e.id, { on: true });
  const s = store.getTask(e.id)!.screen!;
  assert.equal(sh.endsBy(store.getTask(e.id)!, s.until), 'time');
  assert.equal(sh.endsBy(store.getTask(e.id)!, s.since + 5 * 60_000 + 1), 'idle');
  await screen(c.id, { on: false });
  await screen(e.id, { on: false });
});

test('an archived or incognito chat cannot start it', async () => {
  const t = chat('Old');
  store.updateTask(t.id, { status: 'archived' });
  assert.equal((await screen(t.id, { on: true })).status, 400);
});

test('the cua proxy: refuses in the background, lets a watched hold through, keeps sensitive windows out', async () => {
  const { proxyServer } = await import('./mcpproxy.ts');
  const t = chat('Proxy');
  const cfg = { type: 'mac', person: null, command: 'cua-driver', args: ['mcp'] };
  const srv = proxyServer('cua_mac', cfg as never, dir, { task: t.id }) as unknown as { instance: { connect(t: unknown): Promise<void> } };
  const sent: { id: number; result?: { isError?: boolean; content: { text: string }[] }; error?: { message: string } }[] = [];
  const tr = { onmessage: null as null | ((m: unknown) => void), onclose: undefined, start: async () => {}, send: async (m: never) => void sent.push(m), close: async () => {} };
  await srv.instance.connect(tr);
  let id = 0;
  const call = async (name: string, args: Record<string, unknown>) => {
    const n = ++id;
    tr.onmessage!({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } });
    const { until } = await import('./testuntil.ts');
    await until(`answer ${n}`, () => sent.some((m) => m.id === n), 10_000);
    return sent.find((m) => m.id === n)!;
  };
  const text = (m: Awaited<ReturnType<typeof call>>) => m.result?.content?.[0]?.text ?? m.error?.message ?? '';
  assert.match(text(await call('click', fg)), /^Refused by Taskdesk: click on the desktop scope/);
  await screen(t.id, { on: true });
  assert.match(text(await call('click', fg)), /^Refused by Taskdesk: Drive my screen needs the Taskdesk desktop app/);
  await screen(t.id, { watch: true, inputAgoMs: null });
  assert.match(text(await call('bring_to_front', { bundle_id: 'com.apple.systempreferences' })), /never drives password/);
  // Let through: it goes on to the computer (none is connected here) and counts as the agent's call while it runs,
  // so input meanwhile is not the person's. Cancelled, it ends.
  const n = ++id;
  tr.onmessage!({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name: 'click', arguments: fg } });
  assert.ok(!sent.some((m) => m.id === n && /Refused/.test(text(m))), 'not refused');
  sh.watchReport(null, 0, Date.now() + 60_000);
  assert.equal(store.getTask(t.id)?.screen?.paused, null, "input during the agent's call");
  tr.onmessage!({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: n, reason: 'test' } });
  await screen(t.id, { on: false });
});

// Incoming webhooks: Settings management (/api/webhooks) and public trigger endpoint (POST /webhook/<token>).
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import type { Ctx } from '../ctx.ts';
import { ctxPerson, insideHome, personHome } from '../authz.ts';
import { isServer, publicHosts } from '../mode.ts';
import { meshConfig } from '../mesh.ts';
import { getPerson, isMultiplayer } from '../people.ts';
import { asPerson } from '../settings.ts';
import {
  WEBHOOK_BODY_LIMIT,
  WEBHOOK_PREFIX,
  checkWebhookRateLimit,
  createWebhook,
  deliveryLinks,
  deliverySummary,
  extractWebhookToken,
  formatWebhookPrompt,
  getWebhookById,
  getWebhookDelivery,
  hasAnyWebhooks,
  listWebhookDeliveries,
  listWebhooks,
  parseWebhookPayload,
  recordWebhookDelivery,
  recordWebhookUse,
  revokeWebhook,
  taskForLinks,
  updateWebhook,
  verifyWebhookToken,
  webhookEvent,
  webhookTaskNote,
  type PublicWebhookDelivery,
  type WebhookPayload,
  type WebhookRecord,
} from '../webhooks.ts';
import { idempotent } from '../idempotency.ts';
import { allowedHost, expandHome, json, readBody, requestHost, route, type Router } from './router.ts';
import { replyTaskFromWebhook, startTaskFromWebhook } from './tasks.ts';

const byAgent = (ctx: Ctx) => ctx.actor.kind === 'agent' || !!ctx.via;

function decodeId(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', 'taskdesk.localhost']);

/** A name only a private network reaches: a tailnet (MagicDNS `*.ts.net`, a 100.64/10 address), the server's name on
 *  its Taskdesk network, the Taskdesk network's own control host (Headscale holds 443 there), this machine. CI or
 *  Sentry cannot post to it, so Settings never offers it as public (Tailscale Funnel may make a ts.net name public, but
 *  Taskdesk cannot tell, so it says so instead). Pure. */
export function privateWebhookHost(host: string, mesh: { name?: string | null; control?: string | null } = {}): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  if (LOCAL_HOSTS.has(h) || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h.endsWith('.ts.net') || h.endsWith('.mesh.internal')) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(h)) return true;
  if (mesh.name && h === mesh.name.toLowerCase()) return true;
  if (mesh.control) {
    try {
      if (h === new URL(mesh.control).hostname.toLowerCase()) return true;
    } catch {}
  }
  return false;
}

/** The webhook base Settings shows and whether the internet can reach it (pure): a public name of the server first
 *  (TASKDESK_PUBLIC_HOSTS, e.g. behind a reverse proxy), else the address this page came from, marked private. */
export function pickWebhookBase(o: { server: boolean; publicHosts: string[]; requestHost: string | null; rawHost: string | null; mesh?: { name?: string | null; control?: string | null } }): { url: string; public: boolean } {
  const priv = (h: string) => privateWebhookHost(h, o.mesh);
  const pub = o.publicHosts.find((h) => !priv(h));
  if (o.server && pub) return { url: `https://${pub}`, public: true };
  const host = o.requestHost;
  if (host && !LOCAL_HOSTS.has(host.toLowerCase())) return { url: `https://${host}`, public: !priv(host) };
  return { url: `http://${o.rawHost || '127.0.0.1:5270'}`, public: false };
}

/** Base URL shown in Settings when copying a webhook URL, and whether it is reachable from the internet. */
export function webhookBase(req: http.IncomingMessage): { url: string; public: boolean } {
  const cfg = meshConfig();
  return pickWebhookBase({
    server: isServer(),
    publicHosts: publicHosts(),
    requestHost: requestHost(req),
    rawHost: typeof req.headers.host === 'string' && req.headers.host.trim() ? req.headers.host.trim() : null,
    mesh: { name: process.env.TASKDESK_MESH_NAME?.trim() || null, control: cfg?.control ?? null },
  });
}

async function readRawBody(req: http.IncomingMessage, limit: number): Promise<{ ok: true; raw: string } | { ok: false; status: 413; error: string }> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) {
      req.resume();
      return { ok: false, status: 413, error: `Webhook payload exceeds ${limit} bytes.` };
    }
    chunks.push(buf);
  }
  return { ok: true, raw: Buffer.concat(chunks).toString('utf8') };
}

export type WebhookDispatchDeps = {
  startTask?: typeof startTaskFromWebhook;
  replyTask?: typeof replyTaskFromWebhook;
};

type DispatchMeta = {
  source?: string;
  event?: string;
  replayedFrom?: string;
  now?: number;
};

/** Dispatches a validated payload for a webhook (live delivery, test fire, or replay) and records the delivery log entry. */
async function dispatchWebhookPayload(
  rec: WebhookRecord,
  payload: WebhookPayload,
  deps: WebhookDispatchDeps,
  meta: DispatchMeta = {},
): Promise<{ status: number; body: Record<string, unknown>; delivery: PublicWebhookDelivery }> {
  const prompt = formatWebhookPrompt(rec.name, payload);
  const ctx: Ctx = { person: rec.person, actor: { kind: 'system' } };
  const startTask = deps.startTask ?? startTaskFromWebhook;
  const replyTask = deps.replyTask ?? replyTaskFromWebhook;
  let replied = false;

  const result = await asPerson(rec.person, async () => {
    // With replies allowed, a delivery that names a link one of the person's open tasks produced (its PR, issue,
    // deploy) goes into that task instead of starting one.
    const hit = !payload.taskId && rec.allowReply ? taskForLinks(rec.person, deliveryLinks(payload.text)) : null;
    if (hit) {
      replied = true;
      return replyTask(ctx, hit.taskId, { prompt: formatWebhookPrompt(rec.name, payload, hit.link), webhookName: rec.name });
    }
    if (payload.taskId) {
      if (!rec.allowReply) {
        return { status: 403, body: { error: 'This webhook is not allowed to reply to existing tasks.' } };
      }
      replied = true;
      return replyTask(ctx, payload.taskId, { prompt, webhookName: rec.name });
    }
    return startTask(ctx, {
      title: payload.title,
      prompt,
      cwd: rec.cwd ?? payload.cwd, // the person's folder wins: the request is outside input
      note: webhookTaskNote(rec.name, payload.source),
      webhookName: rec.name,
    });
  });

  const at = meta.now ?? Date.now();
  if (result.status < 400) recordWebhookUse(rec.id, at);
  const taskId = typeof result.body.taskId === 'string' ? result.body.taskId : undefined;
  const errMsg = typeof result.body.error === 'string' ? result.body.error : undefined;
  const outcome = result.status >= 400 ? 'error' : replied ? 'replied' : 'created';
  const delivery = recordWebhookDelivery({
    webhookId: rec.id,
    webhookName: rec.name,
    person: rec.person,
    at,
    status: result.status,
    outcome,
    ...(meta.source ?? payload.source ? { source: meta.source ?? payload.source } : {}),
    ...(meta.event ? { event: meta.event } : {}),
    ...(payload.title ? { title: payload.title } : {}),
    ...(deliverySummary(payload.text) ? { summary: deliverySummary(payload.text) } : {}),
    ...(taskId ? { taskId } : {}),
    ...(errMsg ? { error: errMsg } : {}),
    ...(meta.replayedFrom ? { replayedFrom: meta.replayedFrom } : {}),
    payload,
  });

  return { status: result.status, body: result.body, delivery };
}

/** Handles `POST /webhook/<token>` (and `POST /webhook` with `Authorization: Bearer <token>`). */
export async function handleIncomingWebhook(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  deps: WebhookDispatchDeps = {},
): Promise<void> {
  res.setHeader('cache-control', 'no-store');
  if (!allowedHost(req)) {
    json(res, 403, { error: 'Forbidden' });
    return;
  }
  if ((req.method ?? 'GET') !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json', allow: 'POST', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
    return;
  }
  if (!hasAnyWebhooks()) {
    json(res, 404, { error: 'Not found' });
    return;
  }
  const token = extractWebhookToken(url.pathname, typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined);
  const rec = token ? verifyWebhookToken(token) : null;
  if (!rec) {
    json(res, 404, { error: 'Not found' });
    return;
  }
  if (isMultiplayer() && (!rec.person || !getPerson(rec.person))) {
    json(res, 404, { error: 'Not found' });
    return;
  }

  const ev = webhookEvent(req.headers);
  // GitHub checks a new hook with a ping; answering it with an error marks the hook as failing there.
  if (ev?.sender === 'GitHub' && ev.event === 'ping') {
    req.resume();
    recordWebhookDelivery({
      webhookId: rec.id,
      webhookName: rec.name,
      person: rec.person,
      at: Date.now(),
      status: 200,
      outcome: 'ignored',
      source: ev.sender,
      event: ev.event,
      title: 'GitHub ping',
    });
    json(res, 200, { ok: true });
    return;
  }

  // A sender that delivers again (a timeout, a 5xx, Redeliver) gets the first answer instead of starting a second
  // task: GitHub, Sentry and Linear by their delivery id, anything else by an Idempotency-Key. Called before anything
  // awaits, so the body is hashed as it comes in.
  await idempotent(`webhook:${rec.id}`, req, res, async () => {
    const rl = checkWebhookRateLimit(rec.id);
    if (!rl.ok) {
      recordWebhookDelivery({
        webhookId: rec.id,
        webhookName: rec.name,
        person: rec.person,
        at: Date.now(),
        status: 429,
        outcome: 'error',
        ...(ev?.sender ? { source: ev.sender } : {}),
        ...(ev?.event ? { event: ev.event } : {}),
        error: 'Rate limit exceeded. Try again later.',
      });
      res.writeHead(429, {
        'content-type': 'application/json',
        'retry-after': String(rl.retryAfterSeconds),
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ error: 'Rate limit exceeded. Try again later.' }));
      return;
    }

    const bodyRes = await readRawBody(req, WEBHOOK_BODY_LIMIT);
    if (!bodyRes.ok) {
      recordWebhookDelivery({
        webhookId: rec.id,
        webhookName: rec.name,
        person: rec.person,
        at: Date.now(),
        status: bodyRes.status,
        outcome: 'error',
        ...(ev?.sender ? { source: ev.sender } : {}),
        ...(ev?.event ? { event: ev.event } : {}),
        error: bodyRes.error,
      });
      json(res, bodyRes.status, { error: bodyRes.error });
      return;
    }

    const parsed = parseWebhookPayload(bodyRes.raw, String(req.headers['content-type'] ?? 'application/json'), ev);
    if (!parsed.ok) {
      recordWebhookDelivery({
        webhookId: rec.id,
        webhookName: rec.name,
        person: rec.person,
        at: Date.now(),
        status: 400,
        outcome: 'error',
        ...(ev?.sender ? { source: ev.sender } : {}),
        ...(ev?.event ? { event: ev.event } : {}),
        error: parsed.error,
      });
      json(res, 400, { error: parsed.error });
      return;
    }

    const result = await dispatchWebhookPayload(rec, parsed.payload, deps, {
      source: ev?.sender,
      event: ev?.event,
    });
    json(res, result.status, result.body);
  }, Date.now(), ev?.delivery);
}

/** Registers authenticated management routes `/api/webhooks`, `/api/webhooks/deliveries`, and `/api/webhooks/:id`. */
export function register(router: Router, deps: WebhookDispatchDeps = {}) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'webhooks') return false;

    if (parts.length === 3 && parts[2] === 'deliveries' && method === 'GET') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can view webhook deliveries (Settings › Webhooks).' });
      const webhookId = url.searchParams.get('webhookId')?.trim() || undefined;
      return json(res, 200, { deliveries: listWebhookDeliveries(ctx.person, webhookId) });
    }

    if (parts.length === 5 && parts[2] === 'deliveries' && parts[4] === 'replay' && method === 'POST') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can replay a webhook delivery (Settings › Webhooks).' });
      const deliveryId = decodeId(parts[3]);
      if (deliveryId === null) return json(res, 400, { error: 'Invalid delivery id.' });
      const orig = getWebhookDelivery(ctx.person, deliveryId);
      if (!orig) return json(res, 404, { error: 'Delivery not found.' });
      if (!orig.payload) return json(res, 400, { error: 'This delivery has no payload to replay.' });
      const rec = getWebhookById(ctx.person, orig.webhookId);
      if (!rec) return json(res, 404, { error: 'Webhook was revoked.' });
      const result = await dispatchWebhookPayload(rec, orig.payload, deps, {
        source: orig.source,
        event: orig.event,
        replayedFrom: orig.id,
      });
      return json(res, result.status, { ...result.body, delivery: result.delivery });
    }

    if (parts.length === 4 && parts[3] === 'test' && method === 'POST') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can test an incoming webhook (Settings › Webhooks).' });
      const id = decodeId(parts[2]);
      if (id === null) return json(res, 400, { error: 'Invalid webhook id.' });
      const rec = getWebhookById(ctx.person, id);
      if (!rec) return json(res, 404, { error: 'Webhook not found.' });
      const body = await readBody(req);
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : `Test: ${rec.name}`;
      const text =
        typeof body.text === 'string' && body.text.trim()
          ? body.text.trim()
          : `Test delivery sent from Settings › Webhooks for “${rec.name}”. Confirm you received this and then finish.`;
      const result = await dispatchWebhookPayload(
        rec,
        { title, text, source: 'Test' },
        deps,
        { source: 'Test', event: 'test' },
      );
      return json(res, result.status, { ...result.body, delivery: result.delivery });
    }

    if (parts.length === 2 && method === 'GET') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can view incoming webhooks (Settings › Webhooks).' });
      const base = webhookBase(req);
      return json(res, 200, { webhooks: listWebhooks(ctx.person), baseUrl: base.url, basePublic: base.public });
    }

    if (parts.length === 2 && method === 'POST') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can create an incoming webhook (Settings › Webhooks).' });
      const body = await readBody(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) return json(res, 400, { error: 'Give the webhook a name.' });

      let cwd: string | undefined;
      if (typeof body.cwd === 'string' && body.cwd.trim()) {
        const me = ctxPerson(ctx);
        const home = me ? personHome(me) : os.homedir();
        const resolved = expandHome(body.cwd.trim(), home);
        if (me && !insideHome(me, resolved)) return json(res, 400, { error: 'Pick a folder in your home folder.' });
        let isDir = false;
        try {
          isDir = fs.statSync(resolved).isDirectory();
        } catch {
          isDir = false;
        }
        if (!isDir) return json(res, 400, { error: 'This folder does not exist.' });
        cwd = resolved;
      }

      try {
        const { webhook, token } = createWebhook(ctx.person, { name, cwd, allowReply: body.allowReply === true });
        const base = webhookBase(req);
        return json(res, 201, { webhook, token, url: `${base.url}${WEBHOOK_PREFIX}${token}`, public: base.public });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (parts.length === 3 && method === 'PATCH') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can change an incoming webhook (Settings › Webhooks).' });
      const id = decodeId(parts[2]);
      if (id === null) return json(res, 400, { error: 'Invalid webhook id.' });
      const body = await readBody(req);
      if (typeof body.allowReply !== 'boolean') return json(res, 400, { error: 'Field "allowReply" must be true or false.' });
      const webhook = updateWebhook(ctx.person, id, { allowReply: body.allowReply });
      if (!webhook) return json(res, 404, { error: 'Webhook not found.' });
      return json(res, 200, { webhook });
    }

    if (parts.length === 3 && method === 'DELETE') {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person can revoke an incoming webhook (Settings › Webhooks).' });
      const id = decodeId(parts[2]);
      if (id === null) return json(res, 400, { error: 'Invalid webhook id.' });
      if (!revokeWebhook(ctx.person, id)) return json(res, 404, { error: 'Webhook not found.' });
      return json(res, 200, { ok: true });
    }

    return false;
  });
}

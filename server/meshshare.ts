// Network-only share links for the Taskdesk network (#1240):
// Publishes a local TCP port on the server (127.0.0.1:<port>) behind Taskdesk's authenticated network surface at
// /s/<id>/ (and deep link taskdesk://share/<id>). Only devices on the server's network with an allowed person's
// identity can open it; unauthenticated or outside callers never reach it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DATA_DIR } from './store.ts';

export const SHARE_PREFIX = '/s/';
const FILE = () => path.join(DATA_DIR, 'mesh-shares.json');

export type MeshShare = {
  id: string;
  port: number;
  label: string;
  owner: string;
  /** Empty = owner only; otherwise the named people on this server who may also open the link. */
  people: string[];
  task?: string;
  createdAt: number;
};

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // Never forward Taskdesk identity / auth credentials to an upstream local dev server.
  'authorization',
  'cookie',
  'x-taskdesk',
  'x-taskdesk-net',
  'x-taskdesk-mcp',
  'tailscale-user-login',
  'tailscale-user-name',
  'tailscale-user-profile-pic',
]);

let cache: MeshShare[] | null = null;

export function resetShareCache() {
  cache = null;
}

function load(): MeshShare[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), 'utf8')) as unknown;
    cache = Array.isArray(raw)
      ? (raw as MeshShare[]).filter(
          (s) => s && typeof s.id === 'string' && Number.isInteger(s.port) && typeof s.owner === 'string' && Array.isArray(s.people),
        )
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function save(list: MeshShare[]) {
  cache = list;
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}

/** Ports allowed to be shared: non-privileged TCP ports (1024..65535), never Taskdesk's own ports. */
export function validSharePort(port: unknown, blocked: number[] = []): port is number {
  const n = typeof port === 'number' ? port : Number(port);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return false;
  return !blocked.includes(n);
}

/** Whether `person` may open `share`. In multiplayer mode, only the owner or explicitly named people may access it. */
export function canAccessShare(share: MeshShare, person: string | null | undefined, multi: boolean): boolean {
  if (!multi) return true;
  if (!person) return false;
  return share.owner === person || share.people.includes(person);
}

/** Whether `person` may stop/delete `share`. */
export function canManageShare(share: MeshShare, person: string | null | undefined, multi: boolean, admin = false): boolean {
  if (!multi || admin) return true;
  return !!person && share.owner === person;
}

export const sharePath = (id: string) => `${SHARE_PREFIX}${id}/`;
export const shareDeepLink = (id: string) => `taskdesk://share/${id}`;

/** Parses `/s/<id>` or `/s/<id>/rest...` into `{ id, rest }`, or null. */
export function parseSharePath(pathname: string): { id: string; rest: string } | null {
  if (!pathname.startsWith(SHARE_PREFIX)) return null;
  const after = pathname.slice(SHARE_PREFIX.length);
  const slash = after.indexOf('/');
  const id = slash === -1 ? after : after.slice(0, slash);
  if (!/^[a-f0-9]{12,32}$/.test(id)) return null;
  const rest = slash === -1 ? '/' : after.slice(slash) || '/';
  return { id, rest };
}

/** Parses `taskdesk://share/<id>` and returns the share id, or null. */
export function parseShareDeepLink(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'taskdesk:' || u.hostname !== 'share') return null;
    const id = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    return /^[a-f0-9]{12,32}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function listShares(person: string | null | undefined, multi: boolean): MeshShare[] {
  return load().filter((s) => canAccessShare(s, person, multi));
}

export function getShare(id: string): MeshShare | undefined {
  return load().find((s) => s.id === id);
}

export function createShare(opts: {
  port: number;
  label?: string;
  owner: string;
  people?: string[];
  task?: string;
  blockedPorts?: number[];
  now?: number;
}): MeshShare {
  if (!validSharePort(opts.port, opts.blockedPorts ?? [])) {
    throw new Error(`Invalid share port: ${opts.port} (must be 1024–65535 and not a Taskdesk service port).`);
  }
  const cleanPeople = [...new Set((opts.people ?? []).map((p) => String(p).trim()).filter((p) => p && p !== opts.owner))];
  const label = String(opts.label ?? '').trim().slice(0, 120) || `Port ${opts.port}`;
  const list = load();
  // Reuse an existing share by the same owner on the same port (updating label/people) to avoid duplicate links.
  const existing = list.find((s) => s.owner === opts.owner && s.port === opts.port);
  if (existing) {
    const updated: MeshShare = {
      ...existing,
      label,
      people: cleanPeople,
      ...(opts.task ? { task: opts.task } : {}),
    };
    save(list.map((s) => (s.id === existing.id ? updated : s)));
    return updated;
  }
  const share: MeshShare = {
    id: crypto.randomBytes(8).toString('hex'),
    port: opts.port,
    label,
    owner: opts.owner,
    people: cleanPeople,
    ...(opts.task ? { task: opts.task } : {}),
    createdAt: opts.now ?? Date.now(),
  };
  save([...list, share]);
  return share;
}

export function deleteShare(id: string, person: string | null | undefined, multi: boolean, admin = false): 'deleted' | 'forbidden' | 'not_found' {
  const list = load();
  const found = list.find((s) => s.id === id);
  if (!found) return 'not_found';
  if (!canManageShare(found, person, multi, admin)) return 'forbidden';
  save(list.filter((s) => s.id !== id));
  return 'deleted';
}

/** Builds clean upstream headers, stripping hop-by-hop and Taskdesk credential headers. */
export function forwardHeaders(inHeaders: http.IncomingHttpHeaders, port: number): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(inHeaders)) {
    if (v === undefined) continue;
    const low = k.toLowerCase();
    if (HOP_BY_HOP.has(low)) continue;
    out[low] = v;
  }
  out.host = `127.0.0.1:${port}`;
  return out;
}

/** Proxies an authenticated HTTP request for `/s/<id>/...` to `127.0.0.1:<share.port>`. */
export function proxyShare(req: http.IncomingMessage, res: http.ServerResponse, share: MeshShare, rest: string, search = '') {
  const upstreamPath = `${rest.startsWith('/') ? rest : `/${rest}`}${search}`;
  const up = http.request(
    {
      hostname: '127.0.0.1',
      port: share.port,
      method: req.method,
      path: upstreamPath,
      headers: forwardHeaders(req.headers, share.port),
      timeout: 30_000,
    },
    (upRes) => {
      const headers: http.OutgoingHttpHeaders = { ...upRes.headers };
      for (const h of ['connection', 'keep-alive', 'transfer-encoding']) delete headers[h];
      // Rewrite root-relative redirects back under /s/<id>/.
      if (typeof headers.location === 'string' && headers.location.startsWith('/') && !headers.location.startsWith('//')) {
        headers.location = `${SHARE_PREFIX}${share.id}${headers.location}`;
      }
      headers['cache-control'] = headers['cache-control'] ?? 'no-store';
      res.writeHead(upRes.statusCode ?? 502, headers);
      upRes.pipe(res);
    },
  );
  up.on('timeout', () => up.destroy(new Error('Upstream timed out')));
  up.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Nothing is listening on port ${share.port}.`);
    }
  });
  req.pipe(up);
}

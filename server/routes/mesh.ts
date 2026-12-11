// The Taskdesk network (mesh.ts, docs/mesh.md): the person's devices on the server's own network.
//   GET    /api/mesh                 → { on, control, devices }
//   POST   /api/mesh/join {kind}     → { code, control, target, expires }: a one-time code for a new device (the person
//                                       only, never an agent)
//   POST   /api/mesh/phone-token     → { token, target, port }: the person's phone-listener token over the mesh, for a
//                                       phone that joined with a setup code without a token (#1309; web UI listener only)
//   DELETE /api/mesh/devices/:id     → the person's own device leaves the network
import type { Ctx } from '../ctx.ts';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { joinCode, meshConfig, meshDevices, removeDevice } from '../mesh.ts';
import { getPerson, isMultiplayer } from '../people.ts';
import { MOBILE_PORT, mobileToken, mobileTokenFor } from '../mobile.ts';

export type MeshPhoneTokenResult = { ok: true; token: string; target: string; port: number } | { ok: false; status: number; error: string };

/**
 * The phone-listener token and target for a phone that joined with a setup code (no token in the link, #1309).
 * Served only on the web UI listener (POST /api/mesh/phone-token, never on the phone listener): the mesh node's
 * login already identifies the person. Refused for agents, unknown logins, without the network, or with mobile off.
 */
export function phoneTokenForMesh(ctx: Ctx): MeshPhoneTokenResult {
  const cfg = meshConfig();
  if (!cfg) return { ok: false, status: 409, error: 'The Taskdesk network is not set up on this server (scripts/server/mesh.sh).' };
  if (process.env.TASKDESK_MOBILE === '0') return { ok: false, status: 409, error: 'The phone listener is off on this server (TASKDESK_MOBILE=0).' };
  if (ctx.actor.kind === 'agent' || !!ctx.via) return { ok: false, status: 403, error: 'Forbidden' };
  let token: string;
  if (isMultiplayer()) {
    if (!ctx.person || ctx.actor.kind !== 'person' || ctx.actor.person !== ctx.person || !getPerson(ctx.person)) return { ok: false, status: 403, error: 'Forbidden' };
    token = mobileTokenFor(ctx.person);
  } else {
    if (ctx.person !== null) return { ok: false, status: 403, error: 'Forbidden' };
    token = mobileToken();
  }
  return { ok: true, token, target: cfg.mobileTarget, port: MOBILE_PORT };
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'mesh') return false;
    const cfg = meshConfig();
    try {
      if (method === 'GET' && parts.length === 2) {
        return json(res, 200, { on: !!cfg, control: cfg?.control ?? null, devices: cfg ? await meshDevices(ctx) : [] });
      }
      if (method === 'POST' && parts[2] === 'join' && parts.length === 3) {
        const body = (await readBody(req)) as { kind?: unknown };
        const phone = body?.kind === 'phone';
        const r = await joinCode(ctx, phone ? 'phone' : 'desktop');
        res.setHeader('cache-control', 'no-store');
        if (!r.ok) return json(res, r.status, { error: r.error });
        // The phone app also needs the person's phone-listener token (as in /api/mobile/pair): one scan does both.
        const code = phone ? `${r.code}&token=${encodeURIComponent(isMultiplayer() && ctx.person ? mobileTokenFor(ctx.person) : mobileToken())}` : r.code;
        return json(res, 200, { code, control: r.control, target: r.target, expires: r.expires });
      }
      if (method === 'POST' && parts[2] === 'phone-token' && parts.length === 3) {
        const r = phoneTokenForMesh(ctx);
        res.setHeader('cache-control', 'no-store');
        return r.ok ? json(res, 200, { token: r.token, target: r.target, port: r.port }) : json(res, r.status, { error: r.error });
      }
      if (method === 'DELETE' && parts[2] === 'devices' && parts.length === 4) {
        return (await removeDevice(ctx, parts[3])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'No such device of yours.' });
      }
    } catch (e) {
      return json(res, 502, { error: (e as Error).message });
    }
    return false;
  });
}

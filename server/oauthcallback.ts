// Finish a browser sign-in for a program on this machine when the browser runs elsewhere (server mode: the person's
// Mac or iPhone). Claude Code's /mcp logins, Codex and other CLIs wait for the browser on http://localhost:<port>/…;
// on a server that address does not load in the person's browser. The person pastes the address the browser ended
// on, and Taskdesk opens it here, where the waiting program gets it. Only http://localhost / 127.0.0.1 / [::1]
// with a port the program opened, never Taskdesk's own ports; GET only, no redirects followed.
const OWN_PORTS = () => new Set([Number(process.env.TASKDESK_PORT ?? 5270), Number(process.env.TASKDESK_MOBILE_PORT ?? 5272)]);

/** The callback URL to open here, or an error for the person. */
export function callbackUrl(input: string): { url: URL } | { error: string } {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return { error: 'That is not an address. Copy the whole address from the browser’s address bar.' };
  }
  if (u.protocol !== 'http:') return { error: 'Only http://localhost addresses: the page the browser could not open after the sign-in.' };
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return { error: 'Only localhost addresses: the page the browser could not open after the sign-in.' };
  const port = Number(u.port);
  if (!port || port < 1024 || OWN_PORTS().has(port)) return { error: 'That port is not a sign-in waiting here.' };
  if (u.username || u.password) return { error: 'The address must not contain a user or password.' };
  return { url: u };
}

/** Opens the callback here. Returns a short line for the person (never the page or the code). */
export async function finishCallback(input: string): Promise<{ ok: boolean; message: string }> {
  const c = callbackUrl(input);
  if ('error' in c) return { ok: false, message: c.error };
  try {
    const r = await fetch(c.url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    await r.body?.cancel().catch(() => {});
    if (r.status >= 200 && r.status < 400) return { ok: true, message: 'Sign-in finished. Check the terminal: the program should say it is signed in.' };
    return { ok: false, message: `The program here answered ${r.status}. Start the sign-in again and paste the new address.` };
  } catch {
    return { ok: false, message: 'Nothing waits on that address here (the sign-in timed out or was finished). Start it again.' };
  }
}

// Multiplayer: a connector sign-in for a person's taskdesk gateway, entirely in the browser. Taskdesk asks the
// person's kit for the authorize link with the redirect https://<public host>/oauth/cb/<person>/<connector>; the
// provider sends the browser back there, and Taskdesk hands that full address to the person's kit, which checks the
// state, exchanges the code with its own PKCE verifier and stores the login. No code or token is kept here.
const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/** A mesh-internal name (`*.mesh.internal` or `TASKDESK_MESH_NAME`): only resolves inside the app's own proxy,
 *  never in a system browser, so it cannot be an OAuth redirect host. */
export function isMeshHost(host: string, mesh?: string | null): boolean {
  const h = host.trim().toLowerCase();
  if (!h) return false;
  const m = mesh?.trim().toLowerCase();
  return (!!m && h === m) || h === 'mesh.internal' || h.endsWith('.mesh.internal');
}

/** The redirect address for a person's connector sign-in, on the public name the request came in on. */
export function gatewayRedirect(host: string, person: string, connector: string): string | null {
  const h = host.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(h) || isMeshHost(h) || !SEGMENT.test(person) || !SEGMENT.test(connector)) return null;
  return `https://${h}/oauth/cb/${encodeURIComponent(person)}/${encodeURIComponent(connector)}`;
}

/** A loopback redirect URI for a desktop app finishing a connector sign-in locally (`http://127.0.0.1:<port>/oauth/cb`). */
export function loopbackRedirect(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') return null;
  const port = Number(u.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || OWN_PORTS().has(port)) return null;
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/oauth/cb') return null;
  return `${u.origin}${u.pathname}`;
}

/** A full loopback callback address the desktop app received (`http://127.0.0.1:<port>/oauth/cb?code&state`), or null. */
export function loopbackCallback(input: string): string | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (!loopbackRedirect(`${u.origin}${u.pathname}`)) return null;
  if (u.username || u.password || u.hash || u.search.length > 8192 || /[\s\0]/.test(u.search)) return null;
  const q = u.searchParams;
  if (!q.get('state') || (!q.get('code') && !q.get('error'))) return null;
  return `${u.origin}${u.pathname}${u.search}`;
}

/** The pieces of /oauth/cb/<person>/<connector>?… and the full address the kit gets, or null for anything else. */
export function gatewayCallback(host: string, pathname: string, search: string): { person: string; connector: string; url: string } | null {
  const m = /^\/oauth\/cb\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  let person: string;
  let connector: string;
  try {
    person = decodeURIComponent(m[1]);
    connector = decodeURIComponent(m[2]);
  } catch {
    return null;
  }
  const base = gatewayRedirect(host, person, connector);
  if (!base || search.length > 8192 || /[\s\0]/.test(search)) return null;
  const q = new URLSearchParams(search);
  // A provider answers with a code and a state, or with an error; nothing else is a sign-in coming back.
  if (!q.get('state') || (!q.get('code') && !q.get('error'))) return null;
  return { person, connector, url: `${base}${search.startsWith('?') ? search : `?${search}`}` };
}

// Server mode: a sign-in finished in the server browser comes back from this machine itself, and `tailscale serve`
// names the node's owner as its login (identity.ts fromThisMachine), not the person who signed in. Such a callback
// counts only for a sign-in Taskdesk started for that person and connector in the last 15 minutes, matched by its
// state (single use); the person's kit then checks the state and its PKCE verifier again.
const SIGNIN_MS = 15 * 60_000;
const startedSignins = new Map<string, { person: string; connector: string; until: number }>();

const stateOf = (url: string): string | null => {
  try {
    return new URL(url).searchParams.get('state') || null;
  } catch {
    return null;
  }
};

/** Remembers a sign-in Taskdesk started (the provider's authorize address with its state). */
export function rememberSignin(authorizeUrl: string, person: string, connector: string, now = Date.now()): void {
  for (const [k, v] of startedSignins) if (v.until <= now) startedSignins.delete(k);
  const state = stateOf(authorizeUrl);
  if (state) startedSignins.set(state, { person, connector, until: now + SIGNIN_MS });
}

/** Is this callback address the answer to a sign-in started for that person and connector? Single use. */
export function takeSignin(callbackUrl: string, person: string, connector: string, now = Date.now()): boolean {
  const state = stateOf(callbackUrl);
  const s = state ? startedSignins.get(state) : undefined;
  if (!state || !s) return false;
  startedSignins.delete(state);
  return s.until > now && s.person === person && s.connector === connector;
}

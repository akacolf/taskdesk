// Local OAuth callback listener for the mesh-joined desktop app (issue #1039).
// When the desktop app reaches a self-hosted server through the Taskdesk mesh, the server's mesh name
// (*.mesh.internal) only resolves inside the app's own proxy, never in the system browser. Instead of asking the
// provider to redirect Chrome to https://<name>.mesh.internal/oauth/cb/..., the desktop app listens on a temporary
// loopback address (http://127.0.0.1:<port>/oauth/cb), passes that redirect when starting the sign-in, receives the
// provider's redirect locally, and forwards it to the server's POST /api/logins/finish over the authenticated mesh.
const http = require('node:http');

const CALLBACK_PATH = '/oauth/cb';
const CONNECTOR_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Plain HTML page shown in the browser tab after a local OAuth callback finishes (HTML-escaped). */
function resultPage(connector, ok, error) {
  const name = escapeHtml(connector);
  const title = ok ? `Signed in to ${name}` : `Sign-in to ${name} failed`;
  const detail = ok
    ? 'The connector is signed in. You can close this tab and return to Taskdesk.'
    : escapeHtml((error || 'The sign-in did not finish.').slice(0, 200)) + ' Start the sign-in again in Taskdesk.';
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:14px -apple-system,system-ui,sans-serif;margin:2rem"><h1 style="font-size:18px">${title}</h1><p>${detail}</p></body>`;
}

/**
 * Starts a one-shot loopback HTTP server on 127.0.0.1:0 for a single connector OAuth callback.
 * Resolves with { redirect, port, close }. Closes automatically after handling one valid callback or after timeoutMs.
 */
function createCallbackServer({ connector, onFinish, onDone, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!CONNECTOR_NAME.test(String(connector || ''))) {
    return Promise.reject(new Error('No such connector.'));
  }
  return new Promise((resolve, reject) => {
    let port = 0;
    let handled = false;
    let closed = false;
    let timer = null;

    const close = () => {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        srv.close();
      } catch {
        // already closed
      }
    };

    const srv = http.createServer(async (req, res) => {
      // DNS-rebinding guard: only accept the exact 127.0.0.1:<port> Host.
      if (req.headers.host !== `127.0.0.1:${port}`) {
        res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Wrong host.');
        return;
      }
      let u;
      try {
        u = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      } catch {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Bad request.');
        return;
      }
      if (req.method !== 'GET' || u.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found.');
        return;
      }
      if (handled) {
        res.writeHead(410, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('This sign-in was already finished. You can close this tab.');
        return;
      }
      const q = u.searchParams;
      if (u.search.length > 8192 || !q.get('state') || (!q.get('code') && !q.get('error'))) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('This sign-in response is incomplete. Start it again in Taskdesk.');
        return;
      }
      handled = true;
      const fullUrl = `http://127.0.0.1:${port}${CALLBACK_PATH}${u.search}`;
      let result;
      try {
        result = (await onFinish(fullUrl)) || { ok: false, error: 'The sign-in did not finish.' };
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      const ok = result.ok === true;
      const error = ok ? '' : String(result.error || 'The sign-in did not finish.').slice(0, 200);
      res.writeHead(ok ? 200 : 400, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      });
      res.end(resultPage(connector, ok, error));
      close();
      try {
        onDone?.({ name: connector, ok, error });
      } catch {
        // ignore listener errors
      }
    });

    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      srv.removeListener('error', reject);
      const addr = srv.address();
      port = typeof addr === 'object' && addr ? addr.port : 0;
      timer = setTimeout(close, timeoutMs);
      timer.unref?.();
      resolve({ redirect: `http://127.0.0.1:${port}${CALLBACK_PATH}`, port, close });
    });
  });
}

module.exports = { CALLBACK_PATH, CONNECTOR_NAME, resultPage, createCallbackServer };

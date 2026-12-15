// Pure parts of the Previews rows (web/artifacts.ts, the Artifacts tab), tested in server/previews.test.ts.
import { clip } from './imagerefs.ts';

/** What a preview row says: the agent's label, else the page's host and path. A host name is cut to its first label
 *  (host.tailXXXX.ts.net: host); an IP address stays whole, or 127.0.0.1 would show as "127". */
export function previewName(p: { url: string; label: string }): string {
  if (p.label.trim()) return p.label.trim();
  // A share link the agent opened without a label: say what it is, not "netshare/<id>/".
  const share = /^taskdesk:\/\/(?:net)?share\/[a-f0-9]{12,32}(\/[^?#]*)?([?#].*)?$/i.exec(p.url);
  if (share) {
    const rest = `${share[1] && share[1] !== '/' ? share[1] : ''}${share[2] ?? ''}`;
    return rest ? `Shared page ${rest}` : 'Shared page';
  }
  try {
    const u = new URL(p.url);
    const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[');
    return `${ip ? u.hostname : u.hostname.split('.')[0]}${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return p.url;
  }
}

/** The Preview tab's name for the page it shows, short like a browser tab's: the agent's label without a trailing
 *  "(…)" note or a file's extension; without a label, a site by its name ("Google" for www.google.com/search?…),
 *  a page on this computer by host and port. At most TAB_NAME_MAX characters, then "…". */
export const TAB_NAME_MAX = 24;
export function previewTabName(p: { url: string; label: string }): string {
  let name = p.label.trim().replace(/\s*\([^()]*\)$/, '').replace(/\.(html?|pdf|md|svg|png|jpe?g|webp|gif|docx?|xlsx?|pptx?|csv|txt)$/i, '');
  if (!name) {
    try {
      const u = new URL(p.url);
      const local = /^(localhost|127\.|\[|\d{1,3}(\.\d{1,3}){3}$)/.test(u.hostname);
      if (/^https?:$/.test(u.protocol) && !local) {
        const parts = u.hostname.replace(/^www\./, '').split('.');
        // example.co.uk: the name is before the two-part ending.
        const two = parts.length > 2 && parts[parts.length - 1].length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts[parts.length - 2]);
        const site = parts[Math.max(0, parts.length - (two ? 3 : 2))];
        name = site.charAt(0).toUpperCase() + site.slice(1);
      } else name = local ? u.host : previewName(p);
    } catch {
      name = previewName(p);
    }
  }
  // Never through an emoji: half a surrogate pair shows as a replacement character in the tab.
  return name.length > TAB_NAME_MAX ? `${clip(name, TAB_NAME_MAX - 1).trimEnd()}…` : name;
}

/** How long ago, short: now, 5 min, 2 h, 3 d. */
export function previewAgo(at: number, now: number): string {
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

/** Why a page in the preview did not load, from the webview's error: `local` a page on the person's computer,
 *  `stopped` nothing listens at its address any more (its dev server ended, or its task closed the port when it was
 *  done; tailscale serve answers HTTP 502 with an empty body when the local port is closed), `other` the rest. */
export function previewFailure(url: string, error: string): 'local' | 'stopped' | 'other' {
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(url)) return 'local';
  return /ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|HTTP_50[234]/.test(error) ? 'stopped' : 'other';
}

/** The message "Ask the agent to start it" puts into the task's reply box. */
export function restartAsk(p: { url: string; label: string }): string {
  return `The preview "${previewName(p)}" (${p.url}) does not load any more: nothing answers at its address. Please start its server again and open it in the preview.`;
}

/** The address a preview shows under "not running": host and port of a page, nothing for a task's own files. */
export function previewAddress(url: string): string {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.pathname.startsWith('/preview/') && !u.port) return '';
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return '';
  }
}

/** How many pages a Previews list shows at first, and how many more each "Show more" adds (the phone apps too). */
export const PAGE_STEP = 8;

/** What kind of page a row is: a task's own file (server/preview.ts), a share link of the server, or a web page. */
export function previewKind(url: string): 'file' | 'share' | 'web' {
  if (url.startsWith('/preview/') || url.startsWith('/') || url.startsWith('file://')) return 'file';
  return url.startsWith('taskdesk://netshare/') ? 'share' : 'web';
}

/** A small picture for a row, only where there is one: a task's image file shows itself, a widget page (the agent's
 *  `widget` tool, `<id>.widget.html`) a scaled-down view of the page. Null for every other page (the row's icon). */
export function previewThumb(url: string): 'image' | 'page' | null {
  if (!url.startsWith('/preview/')) return null;
  const p = url.split(/[?#]/)[0];
  if (/\.widget\.html$/.test(p)) return 'page';
  return /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(p) ? 'image' : null;
}

/** The quiet second part of a row: the file's name, "Shared page", or host:port and path. */
export function previewDetail(url: string): string {
  const kind = previewKind(url);
  if (previewThumb(url) === 'page') return 'Page';
  if (kind === 'share') return 'Shared page';
  if (kind === 'file') {
    const m = /^\/preview\/[\w-]+\/(.*)$/.exec(url);
    const rest = m ? m[1] : url.replace(/^file:\/\//, '');
    const name = rest.split('/').filter(Boolean).pop() ?? '';
    try {
      return decodeURIComponent(name) || 'Files of this task';
    } catch {
      return name || 'Files of this task';
    }
  }
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return url;
  }
}

/** The widget page (the agent's `widget` tool) that should open beside the chat now: the task's newest page when it
 *  is a widget this device has not shown yet (`seen`: the time of the newest one it opened for this task; `since`:
 *  when this device started the rule, so widgets from before it stay in the chat). Null for anything else: a file
 *  or a web page the agent opened is not shown again here (that is open_artifact's own message). Like the phone apps'
 *  "unseen" page (ios/Taskdesk/Previews.swift `unseen`), so a widget opens wherever the person comes to its task. */
export function widgetToOpen<P extends { url: string; at: number }>(previews: P[] | undefined, seen: number | undefined, since: number): P | null {
  const p = previews?.[0];
  if (!p || previewThumb(p.url) !== 'page') return null;
  return p.at > Math.max(seen ?? 0, since) ? p : null;
}

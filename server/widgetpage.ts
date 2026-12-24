// A `widget` page (the agent's widget tool, a chat event) as a page of the local browser: its own address (localbrowser.ts
// `widgetLocalBrowserUrl`), kept in the task's page list in the local browser (`Task.localBrowserPages`) like a file the agent opened, so it opens in
// the side panel, comes back from the list and has the local browser's tools (address bar, pick, screenshot). A newer
// version of the same title takes the older one's place in the list.
import { getEvents, getTask, patchEvent, updateTask, addLocalBrowserPage } from './store.ts';
import { widgetLocalBrowserUrl } from './localbrowser.ts';

/** The address of a widget event's page, or null when the task has no such widget. `keep`: put it into the task's
 *  Local browser list too (the owner's own view; a teammate who only reads gets the address alone). */
export function widgetLocalBrowser(taskId: string, eventId: string, keep = true): string | null {
  const t = getTask(taskId);
  const ev = getEvents(taskId).find((e) => e.id === eventId) as { id: string; kind: string; act?: string; html?: string; title?: string; url?: string } | undefined;
  if (!t || !ev || ev.kind !== 'activity' || ev.act !== 'widget' || !ev.html) return null;
  const url = widgetLocalBrowserUrl(t, ev.id);
  if (ev.url !== url) patchEvent(taskId, ev.id, { url });
  if (keep) {
    const title = ev.title ?? 'Visual';
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    const rest = (t.localBrowserPages ?? []).filter((p) => p.url === url || !(p.url.startsWith(base) && p.label === title));
    updateTask(taskId, { localBrowserPages: addLocalBrowserPage(rest, url, title, Date.now()) });
  }
  return url;
}

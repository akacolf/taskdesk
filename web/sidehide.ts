// Sidebar rows the person hid on this device (the eye button on a row's hover, ⌘K "Sidebar: hide …"). A hidden row's
// page still opens with its keys (G R, G F, G T, G B); ⌘K "Sidebar: show …" brings the row back. The Inbox is not one
// of them: its one switch is Settings › App › Advanced (the `inbox` feature), so a second switch here could leave it on
// but out of sight; an "inbox" saved by an older version drops out when read.
export const SIDE_ROWS = ["later", "scheduled", "todos", "bots"] as const;
export type SideRow = (typeof SIDE_ROWS)[number];
/** Local storage key (this device only). */
export const SIDE_HIDDEN_KEY = "side:hidden";
/** The English names (keys of web/i18n.ts). */
export const SIDE_ROW_NAME: Record<SideRow, string> = { later: "Later", scheduled: "Scheduled", todos: "To-dos", bots: "Bots" }; // i18n-ignore

/** The saved list: known rows only, each once, in sidebar order; anything broken reads as nothing hidden. */
export function readHidden(raw: string | null | undefined): SideRow[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return SIDE_ROWS.filter((r) => v.includes(r));
  } catch {
    return [];
  }
}

/** Hide (or show again) one row. */
export function setHidden(list: readonly SideRow[], row: SideRow, hide: boolean): SideRow[] {
  return SIDE_ROWS.filter((r) => (r === row ? hide : list.includes(r)));
}

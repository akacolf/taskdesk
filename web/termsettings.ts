import type { SettingsId } from "./Settings.tsx";

/** The page to remember before a terminal starts from Settings, or null (nothing open, or beside the chat:
 *  there the sheet shows in the chat column and the page stays). */
export function closePageForTerm(section: SettingsId | null, beside: boolean): SettingsId | null {
  if (!section || beside) return null;
  return section;
}

/** What to open again when the terminal ends: the remembered page, unless the person opened Settings meanwhile
 *  (never stomped). One-shot: the caller drops what it remembered, whatever this returns. */
export function reopenPageForTerm(saved: SettingsId | null, onSettings: boolean): SettingsId | null {
  if (!saved || onSettings) return null;
  return saved;
}

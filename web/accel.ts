// The desktop app's hands-free dictation key (an Electron accelerator, electron/dictation.cjs) in the app's notation,
// and read from a key press in Settings › Voice › Shortcuts. Tested in accel.test.ts.

const ACC_MOD: Record<string, string> = { Control: "⌃", Alt: "⌥", Shift: "⇧", Command: "⌘", Super: "⌘" };

/** An Electron accelerator ("Control+Alt+D") in the app's notation ("⌃⌥D"). */
export function accelText(acc: string): string {
  const parts = acc.split("+");
  const key = parts.pop() ?? "";
  const order = ["Control", "Alt", "Shift", "Command", "Super"];
  return parts.sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((m) => ACC_MOD[m] ?? "").join("") + key;
}

/** The accelerator of a key press for the hands-free key, or null while only modifiers are down or none is held. */
export function accelOf(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }, mac: boolean): string | null {
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) key = e.code;
  else if (e.code === "Space") key = "Space";
  if (!key) return null;
  const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && (mac ? "Command" : "Super")].filter(Boolean) as string[];
  if (!mods.length) return null;
  return [...mods, key].join("+");
}


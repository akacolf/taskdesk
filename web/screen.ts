// Drive my screen (server/screenhold.ts, #4552) as the apps show it: what the chat's banner says and what the palette
// offers. Pure, tested in screen.test.ts.
import type { Task } from './api.ts';

export type ScreenState = 'off' | 'driving' | 'paused' | 'unwatched';

/** How this chat's hold stands: off, the agent may drive, the person took over, or no desktop app watches yet. */
export function screenState(t: Pick<Task, 'screen'> | null | undefined): ScreenState {
  const s = t?.screen;
  if (!s) return 'off';
  if (s.paused) return 'paused';
  return s.watched ? 'driving' : 'unwatched';
}

/** The chat of these whose hold the desktop app on this computer shows and watches (the person's own; at most one). */
export function heldChat<T extends Pick<Task, 'id' | 'screen'>>(tasks: readonly T[], mine: (t: T) => boolean): T | null {
  return tasks.find((t) => !!t.screen && mine(t)) ?? null;
}

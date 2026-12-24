export type ScheduledSelection = { key: string | null; index: number };

/** Hold on to the job across sorting, or take the nearest row after it disappears. */
export function resolveScheduledSelection(keys: readonly string[], previous: ScheduledSelection): ScheduledSelection {
  const found = previous.key === null ? -1 : keys.indexOf(previous.key);
  const index = found < 0 ? Math.max(0, Math.min(previous.index, keys.length - 1)) : found;
  const key = keys[index] ?? null;
  return key === previous.key && index === previous.index ? previous : { key, index };
}

export function moveScheduledSelection(keys: readonly string[], previous: ScheduledSelection, step: -1 | 1): ScheduledSelection {
  const current = resolveScheduledSelection(keys, previous);
  return resolveScheduledSelection(keys, { key: null, index: current.index + step });
}

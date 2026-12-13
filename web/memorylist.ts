// Pure list helpers for Settings › Memory (web/Memory.tsx): type filtering, sorting, and merging local metadata matches
// with server full-text search hits (`GET /api/memory/search?q=`).
import type { MemoryHit, MemoryNoteMeta, MemoryType } from "./api.ts";

export type MemoryTypeFilter = "all" | MemoryType;
export type MemorySort = "newest" | "name" | "size";

export type MemoryDisplayRow = {
  note: MemoryNoteMeta;
  /** Matched snippet from full-text body search, if any. */
  excerpt?: string;
  /** True when the note matched via body search rather than name/description alone. */
  bodyMatch: boolean;
};

/** Count notes per type for the filter pills. */
export function countNotesByType(notes: MemoryNoteMeta[]): Record<MemoryTypeFilter, number> {
  const counts: Record<MemoryTypeFilter, number> = { all: notes.length, user: 0, feedback: 0, project: 0, reference: 0 };
  for (const n of notes) {
    if (n.type === "user" || n.type === "feedback" || n.type === "project" || n.type === "reference") {
      counts[n.type]++;
    }
  }
  return counts;
}

/** Local metadata match (every word appears in name, description, type, or project). */
export function matchesMeta(note: MemoryNoteMeta, words: string[]): boolean {
  if (!words.length) return true;
  const hay = `${note.name} ${note.description} ${note.type ?? ""} ${note.project ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Compare two notes under the chosen sort order. */
export function compareNotes(a: MemoryNoteMeta, b: MemoryNoteMeta, sort: MemorySort): number {
  if (sort === "name") return a.name.localeCompare(b.name);
  if (sort === "size") return b.bytes - a.bytes || b.mtimeMs - a.mtimeMs;
  return b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name);
}

/**
 * Filter and sort memory notes.
 * When `query` is present, combines local metadata hits with server full-text `bodyHits` (by note name),
 * attaching each hit's excerpt. When `query` is present and `sort === 'newest'`, server relevance score ranks
 * full-text hits first; explicit Name/Size sort always respects the chosen sort order.
 */
export function filterAndSortNotes(
  notes: MemoryNoteMeta[],
  opts: { query: string; type: MemoryTypeFilter; sort: MemorySort; bodyHits?: MemoryHit[] },
): MemoryDisplayRow[] {
  const words = opts.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hitMap = new Map<string, MemoryHit>();
  if (words.length && opts.bodyHits) {
    for (const h of opts.bodyHits) hitMap.set(h.name, h);
  }
  const rows: MemoryDisplayRow[] = [];
  for (const note of notes) {
    if (opts.type !== "all" && note.type !== opts.type) continue;
    const metaHit = matchesMeta(note, words);
    const bodyHit = hitMap.get(note.name);
    if (words.length && !metaHit && !bodyHit) continue;
    rows.push({
      note,
      excerpt: bodyHit?.excerpt || undefined,
      bodyMatch: !metaHit && !!bodyHit,
    });
  }
  rows.sort((a, b) => {
    if (words.length && opts.sort === "newest") {
      const sa = hitMap.get(a.note.name)?.score ?? 0;
      const sb = hitMap.get(b.note.name)?.score ?? 0;
      if (sa !== sb) return sb - sa;
    }
    return compareNotes(a.note, b.note, opts.sort);
  });
  return rows;
}

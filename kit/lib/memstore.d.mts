export const INDEX: string;
export const TYPES: string[];
export const STORE_SETTING: string;
export const LIMITS: { notes: number; description: number; body: number; index: number };
export const DUPLICATE: number;
export type NoteType = 'user' | 'feedback' | 'project' | 'reference';
export type NoteMeta = { name: string; file: string; description: string; type: string | null; updated: string | null; source: string | null; project: string | null; mtimeMs: number; bytes: number };
export type Note = NoteMeta & { body: string };
export type SaveInput = { name?: string; title?: string; description: string; type: NoteType; body: string; why?: string; how?: string; project?: string | null; source?: string | null; new?: boolean };
export type Lint = {
  notes: number; bytes: number; indexBytes: number; indexOver: boolean;
  duplicates: { a: string; b: string; score: number }[];
  noType: string[]; noDescription: string[]; tooLong: string[]; notInIndex: string[]; indexWithoutNote: string[];
  oldest: { name: string; updated: string }[]; gonePaths: { name: string; path: string }[]; secrets: string[];
};
export type Hit = { name: string; description: string; type: string | null; updated: string | null; project: string | null; score: number; excerpt: string };
export type Brief = { text: string; shown: number; more: number; total: number };
export type MemoryBundleNote = { name: string; description: string; type: string | null; updated: string | null; source: string | null; project: string | null; body: string };
export type MemoryBundle = { version: 1; exportedAt: string; notes: MemoryBundleNote[] };
export type MemoryExportResult =
  | { format: 'json'; filename: string; bundle: MemoryBundle; count: number }
  | { format: 'md'; filename: string; markdown: string; count: number };
export type MemoryImportResult = {
  dryRun: boolean;
  added: string[];
  updated: string[];
  unchanged: string[];
  skipped: string[];
  invalid: { name: string; reason: string }[];
};
export function formatMemoryMarkdown(bundle: MemoryBundle): string;
export function expand(d: string, home?: string): string;
export function storeDir(home?: string, env?: NodeJS.ProcessEnv): string;
export function slugOf(s: string): string;
export function parseNote(text: string): { meta: { name: string | null; description: string; type: string | null; updated: string | null; source: string | null; project: string | null }; body: string };
export function renderNote(meta: { name: string; description: string; type?: string | null; updated?: string | null; source?: string | null; project?: string | null }, body: string): string;
export function secretIn(text: string): string | null;
export function similarity(a: string, b: string): number;
export function indexLine(n: { name: string; file?: string; description: string; title?: string }): string;
export class Store {
  constructor(dir: string, home?: string);
  dir: string;
  home: string;
  notes(): Note[];
  get(name: string): (Note & { text: string }) | null;
  indexText(): string;
  tombstones(): Record<string, number>;
  reindex(): string;
  save(input: SaveInput, opts?: { now?: number }): { name: string; created: boolean; updated: boolean };
  forget(name: string, opts?: { now?: number }): { name: string; forgotten: true };
  restore(name: string): { name: string; restored: true };
  trash(): { name: string; at: number }[];
  search(query: string, opts?: { limit?: number; project?: string | null }): Hit[];
  brief(opts?: { project?: string | null; budget?: number }): Brief;
  lint(opts?: { home?: string }): Lint;
  exportBundle(opts?: { now?: number }): MemoryBundle;
  exportMarkdown(opts?: { now?: number }): string;
  importBundle(bundle: unknown, opts?: { overwrite?: boolean; dryRun?: boolean; now?: number }): MemoryImportResult;
}
export function claudeFolders(home?: string, store?: string): string[];
export function importClaude(opts?: { home?: string; store?: Store; folders?: string[]; now?: number }): { imported: string[]; updated: string[]; skipped: number; secrets: string[]; renamed: string[]; from: string[]; adopt?: unknown };
export function adoptClaude(opts?: { home?: string; store?: string }): { changed: boolean; from: string | null; why?: string };
export function runOp(op: string, input?: Record<string, unknown>, opts?: { home?: string; dir?: string | null }): unknown;
export const LIKELY_DUPLICATE: number;
export function unadoptClaude(opts?: { home?: string; store?: string }): { changed: boolean; to: string | null };
export function storeSetting(env?: NodeJS.ProcessEnv): string;
export function projectPath(encoded: string, home?: string): string | null;

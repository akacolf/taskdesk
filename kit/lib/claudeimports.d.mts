/** Every `@path` import of a CLAUDE.md text with its 0-based line: anywhere in prose, none in a code span or fenced block. */
export function importRefs(text: string): { ref: string; line: number }[];
/** The existing file an import of `from` names (`~/` from `home`, relative from `from`'s folder, trailing punctuation dropped), or null. */
export function importTarget(ref: string, from: string, home: string): string | null;

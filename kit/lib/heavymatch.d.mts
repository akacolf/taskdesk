export const HOOK_MAX: number;
export function isHeavy(command: string): boolean;
export function hooksPathOf(config: string): string | undefined;
export function heavyGitHook(command: string, cwd: string | undefined, readerFor: (dir: string) => ((file: string, roots?: string[]) => string | null) | null): boolean;

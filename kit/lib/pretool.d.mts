// Types of pretool.mjs for the server (loophooks.ts).
export type HookEntry = { matcher?: string; command: string; timeoutMs: number; source: string };
export type GuardAnswer = { block?: string; input?: Record<string, unknown> } | null;
export function preToolHooks(cwd: string, home?: string): HookEntry[];
export function matches(matcher: string | undefined, tool: string): boolean;
export function runHook(h: HookEntry, payload: Record<string, unknown>, o: { cwd: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<GuardAnswer>;
export function postToolHooks(cwd: string, home?: string): HookEntry[];
export function runPostHook(h: HookEntry, payload: Record<string, unknown>, o: { cwd: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<string | null>;
export function eventHooks(event: string, cwd: string, home?: string): HookEntry[];
export function runEventHook(h: HookEntry, payload: Record<string, unknown>, o: { cwd: string; env?: Record<string, string>; signal?: AbortSignal }): Promise<{ code: number | null; out: string; err: string } | null>;

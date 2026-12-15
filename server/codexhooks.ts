// Taskdesk's checks before a Codex tool call (parity with Claude Code's PreToolUse hooks; tests codexhooks.test.ts).
// Codex runs hooks of Claude Code's shape (`hooks.PreToolUse`: matcher, command hooks, the call as JSON on stdin, exit
// 2 refuses with the reason on stderr), but only hooks it was told to trust. Each Codex turn gets one hook in its config,
// kit/hooks/engine-guard.mjs (the Bot's level, then the person's and the project's Claude Code PreToolUse hooks), and
// the CLI's `--dangerously-bypass-hook-trust`, so it runs without a trust prompt nobody could answer in a background
// turn. That trusts the hooks a repository brings (its .codex/hooks.json) the way Claude Code in Taskdesk trusts the
// project's .claude/settings.json. The SDK has no option for the flag: codexas.ts (shared server) and codexlocal.ts
// (this computer) put it after `exec` when TASKDESK_CODEX_HOOKS=1. After a tool call the same hook with `--post` runs
// the person's and the project's PostToolUse hooks (a formatter, a linter) and hands what they say to the agent.

/** The `hooks` part of a Codex turn's config: engine-guard for every tool, with the Bot's level when the task is a Bot,
 *  before the call; engine-guard --post after it. */
type HookList = { matcher: string; hooks: { type: 'command'; command: string; timeout: number }[] }[];

/** `chatContext`: the address a chat task's (WhatsApp) Codex fetches its context from after a compaction. Codex runs
 *  SessionStart hooks with source "compact" like Claude Code and puts their additionalContext into the compacted
 *  session (tested with Codex 0.177.1), so the chat keeps its open threads and last days (chatHooks in runner.ts). */
export function codexHooks(node: string, kit: string, botLevel?: number | null, chatContext?: string): { PreToolUse: HookList; PostToolUse: HookList; SessionStart?: HookList } {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const level = typeof botLevel === 'number' && Number.isFinite(botLevel) ? ` --level ${Math.trunc(botLevel)}` : '';
  const hook = `${q(node)} ${q(`${kit}/hooks/engine-guard.mjs`)}`;
  const guard = {
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command' as const, command: `${hook}${level}`, timeout: 600 }] }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command' as const, command: `${hook} --post`, timeout: 600 }] }],
  };
  if (!chatContext) return guard;
  return { ...guard, SessionStart: [{ matcher: 'compact', hooks: [{ type: 'command', command: `${q(node)} ${q(`${kit}/hooks/chat-context.mjs`)} ${q(chatContext)}`, timeout: 30 }] }] };
}

export const HOOK_TRUST_FLAG = '--dangerously-bypass-hook-trust';

/** The CLI's argv with the hook-trust flag right after `exec` (on), unchanged otherwise (pure). */
export function withHookTrust(argv: string[], on: boolean): string[] {
  const i = argv.indexOf('exec');
  if (!on || i < 0 || argv.includes(HOOK_TRUST_FLAG)) return argv;
  return [...argv.slice(0, i + 1), HOOK_TRUST_FLAG, ...argv.slice(i + 1)];
}

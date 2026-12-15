// The PreToolUse hooks of a loop session (agentloop.ts `guard`): the checks Claude Code runs before a tool call, for
// the loop's own tool calls. Claude Code runs the command hooks of the person's and the project's settings (the kit's
// no-ai-attribution, pinned-installs, merge-needs-green, private-scan, … from `taskdesk setup`); the loop runs the
// same commands the same way: the call as JSON on stdin, exit 2 (or a JSON "deny"/"block" answer) refuses it with the
// hook's text; "ask"/"defer" refuse it too, since nobody can answer during a loop turn. On top, a Bot's level is
// always checked in process (`levelBlock`, the rule merge-needs-green runs as a hook), so a Bot below level 2 or 3
// never merges or deploys, also without the team profile. And on a server the heavy-job slots wrap a heavy Bash
// command (heavy.ts), as for Claude Code. After a tool call that worked, the PostToolUse hooks run (`loopAfter`: a
// formatter after Edit, a linter that tells the model what broke), after one that failed the PostToolUseFailure hooks
// (`loopFailed`: a hint for the error, a log), and before each turn's message the UserPromptSubmit
// hooks (`loopPrompt`: context for the model, or a refusal of the message), and when the model ends its turn the Stop
// hooks (`loopStop`: a reason to go on), and before a compaction the PreCompact hooks (`loopPreCompact`: instructions
// for the summary), and when a turn starts or resumes the session and after a compaction the SessionStart hooks
// (`loopSessionStart`: context such as the branch or open issues). Tests: agentloop.test.ts, loophooks.test.ts.
import { levelBlock } from '../kit/hooks/merge-needs-green.mjs';
import { eventHooks, matches, postToolHooks, preToolHooks, runEventHook, runHook, runPostHook, type GuardAnswer, type HookEntry } from '../kit/lib/pretool.mjs';

// The hooks themselves live in the kit (kit/lib/pretool.mjs), so the hook Codex runs (kit/hooks/engine-guard.mjs) reads
// and runs them the same way.
export { eventHooks, matches, postToolHooks, preToolHooks, runEventHook, runHook, runPostHook, type GuardAnswer, type HookEntry };

/** Unwraps a `connectors.call_tool` invocation into the target MCP tool call it forwards to, or null when listing tools. */
export function unwrapCallTool(tool: string, input: Record<string, unknown>): { tool: string; input: Record<string, unknown> } | null {
  if (tool !== 'mcp__connectors__call_tool' && tool !== 'call_tool') return null;
  const server = typeof input.server === 'string' ? input.server : '';
  const target = typeof input.tool === 'string' ? input.tool : '';
  if (!server || !target) return null;
  const raw = input.arguments;
  const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { tool: `mcp__${server}__${target}`, input: args };
}

/**
 * The loop's guard for one session: before each tool call, the Bot level, then every matching hook (in order; the
 * first refusal wins, an input a hook changed goes on to the next and is checked against the level again), then
 * `rewrite` (the heavy-job slots). `tool` is the name Claude Code would see (Bash, Edit, mcp__server__tool).
 */
export function loopGuard(o: { cwd: string; env: Record<string, string>; sessionId: string; botLevel?: string; hooks?: HookEntry[]; rewrite?: (tool: string, input: Record<string, unknown>) => Record<string, unknown> | null; signal?: AbortSignal }) {
  const hooks = o.hooks ?? preToolHooks(o.cwd);
  // One call through the Bot level and the matching hooks: why it is refused, or the input that runs (a hook's
  // `updatedInput` goes on to the next hooks and is checked against the level again).
  const check = async (tool: string, input: Record<string, unknown>): Promise<{ block: string } | { input: Record<string, unknown>; changed: boolean }> => {
    const level = levelBlock({ tool_name: tool, tool_input: input, cwd: o.cwd }, o.botLevel ?? '');
    if (level) return { block: `Blocked by taskdesk (merge-needs-green): ${level}` };
    let current = input;
    let changed = false;
    for (const h of hooks) {
      if (!matches(h.matcher, tool)) continue;
      // Stop during an earlier hook: the abort listener of a hook started now would never fire.
      if (o.signal?.aborted) return { block: 'Stopped.' };
      const answer = await runHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: current }, o);
      if (answer?.block) return { block: answer.block };
      if (answer?.input) (current = answer.input), (changed = true);
    }
    const after = changed ? levelBlock({ tool_name: tool, tool_input: current, cwd: o.cwd }, o.botLevel ?? '') : null;
    if (after) return { block: `Blocked by taskdesk (merge-needs-green): ${after}` };
    return { input: current, changed };
  };
  return async (tool: string, input: Record<string, unknown>): Promise<GuardAnswer> => {
    const outer = await check(tool, input);
    if ('block' in outer) return { block: outer.block };
    let current = outer.input;
    let changed = outer.changed;
    // `connectors.call_tool` forwards to any connector tool (`enginemcp.ts`): evaluate the unwrapped target tool call
    // too so a Bot cannot bypass `levelBlock` or PreToolUse hooks through the wrapper. A hook's change to the target's
    // input goes back into the wrapper's `arguments`.
    const inner = unwrapCallTool(tool, current);
    if (inner) {
      const r = await check(inner.tool, inner.input);
      if ('block' in r) return { block: r.block };
      if (r.changed) (current = { ...current, arguments: r.input }), (changed = true);
    }
    const next = o.rewrite?.(tool, current);
    return next ? { input: next } : changed ? { input: current } : null;
  };
}

/**
 * The loop's PostToolUse hooks for one session: after a tool call that worked, every matching hook in order, as Claude
 * Code runs them (the call and its result as JSON on stdin; `tool_response` is the result's text, the loop has no
 * structured one). What the hooks tell the model (exit 2's stderr, `decision: "block"`'s reason, `additionalContext`)
 * comes back as one text, or null. The tool already ran, so nothing is undone. Stop runs no hook after it.
 */
export function loopAfter(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? postToolHooks(o.cwd);
  return async (tool: string, input: Record<string, unknown>, result: string): Promise<string | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (!matches(h.matcher, tool)) continue;
      if (o.signal?.aborted) break;
      const text = await runPostHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: input, tool_response: result }, o);
      if (text) said.push(text);
    }
    return said.length ? said.join('\n') : null;
  };
}

/**
 * The loop's PostToolUseFailure hooks for one session: after a tool call that started and failed (an error result or a
 * throw), every hook whose matcher matches the tool, in order, as Claude Code runs them: the call as JSON on stdin with
 * `error` (the error's text), `is_interrupt` (always false: Stop runs no hook) and `duration_ms`. What the hooks tell
 * the model (exit 2's stderr, `decision: "block"`'s reason, `additionalContext`) comes back as one text, or null; plain
 * output says nothing, as in Claude Code. Stop runs no hook after it.
 */
export function loopFailed(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? eventHooks('PostToolUseFailure', o.cwd);
  return async (tool: string, input: Record<string, unknown>, error: string, ms: number): Promise<string | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (!matches(h.matcher, tool)) continue;
      if (o.signal?.aborted) break;
      const text = await runPostHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'PostToolUseFailure', tool_name: tool, tool_input: input, error, is_interrupt: false, duration_ms: ms }, o);
      if (text) said.push(text);
    }
    return said.length ? said.join('\n') : null;
  };
}

/** A hook's stdout as Claude Code's JSON answer, or null for plain output. */
function jsonAnswer(out: string): Record<string, any> | null {
  try {
    const j = JSON.parse(out) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, any>) : null;
  } catch {
    return null;
  }
}

/**
 * The loop's UserPromptSubmit hooks for one session: before a turn's message goes to the model, every hook in order, as
 * Claude Code runs them (no matcher; the message as `prompt` in the JSON on stdin). Exit 2 (its stderr), `decision:
 * "block"` (its `reason`) or `continue: false` (its `stopReason`) refuses the message: the model never sees it. Else
 * exit 0's plain stdout and `hookSpecificOutput.additionalContext` are context the model gets with the message. Another
 * exit or a timeout says nothing and lets the message go. Stop runs no hook after it.
 */
export function loopPrompt(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? eventHooks('UserPromptSubmit', o.cwd);
  return async (prompt: string): Promise<{ block?: string; context?: string } | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (o.signal?.aborted) break;
      const r = await runEventHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'UserPromptSubmit', prompt }, o);
      if (!r) continue;
      if (r.code === 2) return { block: r.err.trim() || 'Blocked by a hook.' };
      if (r.code !== 0) continue;
      const j = jsonAnswer(r.out);
      if (!j) {
        if (r.out.trim()) said.push(r.out.trim());
        continue;
      }
      if (j.continue === false) return { block: (typeof j.stopReason === 'string' && j.stopReason.trim()) || 'Blocked by a hook.' };
      if (j.decision === 'block') return { block: (typeof j.reason === 'string' && j.reason.trim()) || 'Blocked by a hook.' };
      const extra = j.hookSpecificOutput?.additionalContext;
      if (typeof extra === 'string' && extra.trim()) said.push(extra.trim());
    }
    return said.length ? { context: said.join('\n') } : null;
  };
}

/**
 * The loop's Stop hooks for one session: when the model answers without a tool call, every hook in order, as Claude Code
 * runs them (no matcher; `stop_hook_active` is true when a Stop hook already sent the model back in this turn). Exit 2
 * (its stderr) or `decision: "block"` (its `reason`) keeps the turn going: the reasons come back as one text for the
 * model. `continue: false`, another exit, a timeout or Stop let the turn end.
 */
export function loopStop(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? eventHooks('Stop', o.cwd);
  return async (active: boolean): Promise<string | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (o.signal?.aborted) return null;
      const r = await runEventHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'Stop', stop_hook_active: active }, o);
      if (!r) continue;
      if (r.code === 2) {
        said.push(r.err.trim() || 'A Stop hook asks you to go on.');
        continue;
      }
      if (r.code !== 0) continue;
      const j = jsonAnswer(r.out);
      // continue: false ends the turn whatever the others say, as in Claude Code.
      if (j?.continue === false) return null;
      if (j?.decision === 'block') said.push((typeof j.reason === 'string' && j.reason.trim()) || 'A Stop hook asks you to go on.');
    }
    return said.length && !o.signal?.aborted ? said.join('\n') : null;
  };
}

/**
 * The loop's PreCompact hooks for one session: before the loop summarizes the session, every hook whose matcher matches
 * the trigger (`manual` for `/compact` and ⇧C, `auto` near the window), as Claude Code runs them, with `trigger` and
 * `custom_instructions` (what the person wrote after `/compact`) in the JSON on stdin. Exit 0's stdout is more
 * instructions for the summary (the kit's pre-compact: what must survive); anything else says nothing. A hook never
 * stops the compaction. Stop runs no hook after it.
 */
export function loopPreCompact(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? eventHooks('PreCompact', o.cwd);
  return async (trigger: 'manual' | 'auto', instructions: string): Promise<string | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (!matches(h.matcher, trigger)) continue;
      if (o.signal?.aborted) break;
      const r = await runEventHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'PreCompact', trigger, custom_instructions: instructions }, o);
      if (r?.code === 0 && r.out.trim()) said.push(r.out.trim());
    }
    return said.length ? said.join('\n\n') : null;
  };
}

/**
 * The loop's SessionStart hooks for one session: when a turn starts the session (`startup`), resumes it (`resume`: as
 * Claude Code, which Taskdesk resumes for every turn) and after a compaction (`compact`), every hook whose matcher
 * matches the source, in order, as Claude Code runs them, with `source` and `model` in the JSON on stdin. Exit 0's plain
 * stdout and a JSON answer's `hookSpecificOutput.additionalContext` are context for the model; exit 2 (its stderr goes
 * only to the person in Claude Code), another exit or a timeout says nothing, and a hook never stops the turn. Stop runs
 * no hook after it.
 */
export function loopSessionStart(o: { cwd: string; env: Record<string, string>; sessionId: string; hooks?: HookEntry[]; signal?: AbortSignal }) {
  const hooks = o.hooks ?? eventHooks('SessionStart', o.cwd);
  return async (source: 'startup' | 'resume' | 'compact', model: string): Promise<string | null> => {
    const said: string[] = [];
    for (const h of hooks) {
      if (!matches(h.matcher, source)) continue;
      if (o.signal?.aborted) break;
      const r = await runEventHook(h, { session_id: o.sessionId, cwd: o.cwd, hook_event_name: 'SessionStart', source, model }, o);
      if (r?.code !== 0) continue;
      const out = r.out.trim();
      const j = jsonAnswer(out);
      if (!j) {
        if (out) said.push(out);
        continue;
      }
      const extra = j.hookSpecificOutput?.additionalContext;
      if (typeof extra === 'string' && extra.trim()) said.push(extra.trim());
    }
    return said.length ? said.join('\n') : null;
  };
}

// The "Now" line of a working task: what the agent does right now, from its plan (TodoWrite, or TaskCreate/TaskUpdate)
// or else its last step. Shown in the task lists and the header on the web and the iPhone. Pure, tested in now.test.ts.
import type { ChatEvent } from './store.ts';
import { applyPlan, isPlanTool, planOf, type PlanItem } from '../web/plan.ts';
import { splitMcp } from '../web/toolitem.ts';

export { applyPlan, isPlanTool, planOf, type PlanItem };

export type Now = { text: string; step?: number; of?: number };

type ToolEv = Extract<ChatEvent, { kind: 'tool' }>;


/** A short, plain label for a tool step ("Editing web/Chat.tsx", "Running pnpm test"). */
export function stepLabel(ev: ToolEv): string {
  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(ev.input);
  } catch {}
  const file = typeof input.file_path === 'string' ? input.file_path.split('/').slice(-2).join('/') : '';
  const desc = typeof input.description === 'string' ? input.description : '';
  switch (ev.name) {
    case 'Bash':
      return desc || `Running ${String(input.command ?? '').split('\n')[0].slice(0, 60)}`;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return file ? `Editing ${file}` : 'Editing files';
    case 'Read':
      return file ? `Reading ${file}` : 'Reading files';
    case 'Grep':
    case 'Glob':
      return 'Searching the code';
    case 'WebSearch':
    case 'WebFetch':
      return 'Looking things up on the web';
    case 'Agent':
    case 'Task':
      return desc ? `Subagent: ${desc}` : 'Running a subagent';
    default: {
      // A server name may hold "_" (claude.ai connectors "claude_ai_Gmail", plugins "plugin_vercel_vercel"): split as the
      // chat's steps do, and name the connector without those prefixes (prettyServer in web/toolitem.ts does the same).
      const m = splitMcp(ev.name);
      if (m) return `${m.tool.replace(/[_-]/g, ' ')} (${m.server.replace(/^claude_ai_/i, '').replace(/^plugin_[^_]+_/i, '').replace(/^browser.*$/, 'browser').replace(/_/g, ' ')})`;
      return ev.name;
    }
  }
}

/** The Now line from the plan (its item in progress, "step n of m") or else the last step. */
export function nowOf(plan: PlanItem[] | null, last: ToolEv | null): Now | null {
  if (plan?.length) {
    const i = plan.findLastIndex((p) => p.status === 'in_progress');
    if (i >= 0) return { text: (plan[i].activeForm || plan[i].content).slice(0, 120), step: i + 1, of: plan.length };
  }
  if (last) {
    const done = plan?.filter((p) => p.status === 'completed').length;
    return { text: stepLabel(last).slice(0, 120), ...(plan?.length ? { step: Math.min((done ?? 0) + 1, plan.length), of: plan.length } : {}) };
  }
  return null;
}

/** The open to-dos of the newest done card. */
export function openTodosOf(events: ChatEvent[]): { i: number; text: string; due?: string; remind?: number[]; group?: string; agentTask?: string }[] {
  const done = events.findLast((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done' && !(e as { hidden?: boolean }).hidden);
  return (done?.todos ?? []).flatMap((t, i) => (t.done ? [] : [{ i, text: t.text, ...(t.due ? { due: t.due } : {}), ...(t.remind?.length ? { remind: t.remind } : {}), ...(t.group ? { group: t.group } : {}), ...(t.agentTask ? { agentTask: t.agentTask } : {}) }]));
}

/** The ticked to-dos of the newest done card, with when they were ticked (`at`, 0 when it is not known), so a
 *  misclick can be undone from "Your to-dos" › Done. */
export function doneTodosOf(events: ChatEvent[]): { i: number; text: string; at: number }[] {
  const done = events.findLast((e): e is Extract<ChatEvent, { kind: 'done' }> => e.kind === 'done' && !(e as { hidden?: boolean }).hidden);
  return (done?.todos ?? []).flatMap((t, i) => (t.done ? [{ i, text: t.text, at: t.doneAt ?? 0 }] : []));
}

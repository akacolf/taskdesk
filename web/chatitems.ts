// The chat's rows from a task's events (web and desktop app). Pure, tested in chatitems.test.ts.
//
// Every word the agent writes shows, in full: text before a tool call, before or after a card, long markdown.
// Only tool calls are grouped (one line per run of calls, with a chevron to open them); no rule here drops or folds
// the agent's text. The phone apps show every text too (TaskDetailView.swift, ChatScreen.kt).
import type { ChatEvent } from './api.ts';
import { answeredBelow } from './dock.ts';

export type Ev<K extends ChatEvent['kind']> = Extract<ChatEvent, { kind: K }>;
export type Tool = Ev<'tool'> | Ev<'command'>;
export type Item = { type: 'event'; ev: ChatEvent } | { type: 'tools'; id: string; tools: Tool[] };

// Plan bookkeeping and tool loading show as the plan card, not as steps.
export const HIDDEN_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch']);

/** Turn events into chat items: runs of tool calls become one collapsible line; everything else is one row each. */
export function toItems(events: ChatEvent[]): Item[] {
  const items: Item[] = [];
  // An answered card stays where it was while it was open (at the bottom): right above the message that answered
  // it, not up above the text the agent wrote after asking.
  const isReply = (e: ChatEvent) => e.kind === 'user' && e.by !== 'orchestrator' && !e.hidden;
  const held: Item[] = [];
  const hasReplyAfter = (i: number) => events.slice(i + 1).some(isReply);
  const byMsg = answeredBelow(events);
  for (const [i, ev] of events.entries()) {
    if (ev.hidden) continue;
    if (isReply(ev) && held.length) items.push(...held.splice(0));
    if (ev.kind === 'user' && ev.by === 'orchestrator') continue;
    if (ev.kind === 'tool' && HIDDEN_TOOLS.has(ev.name)) continue;
    if (ev.kind === 'tool' || ev.kind === 'command') {
      const last = items[items.length - 1];
      if (last?.type === 'tools') last.tools.push(ev);
      else items.push({ type: 'tools', id: ev.id, tools: [ev] });
    } else if (ev.kind === 'ask' && (ev.answered || byMsg.has(ev.id)) && hasReplyAfter(i)) held.push({ type: 'event', ev });
    else items.push({ type: 'event', ev });
  }
  return [...items, ...held];
}

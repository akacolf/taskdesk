// Only names we know can appear in the service log. The CLI emits JSONL, so its runtime values
// (even event.type) need not match the SDK types. Never keep the event, text, errors or arguments.
import type { CodexTurnEvent } from './codexturn.ts';

const eventNames = new Set<string>([
  'thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'error',
  'item.started', 'item.updated', 'item.completed', 'agent_message.delta', 'reasoning.delta', 'user_message.started',
]);

type Transport = 'sdk' | 'app-server';

type Attempt = {
  transport: Transport;
  runStartedMs: number;
  firstEventMs?: number;
  firstMessageMs?: number;
  turnCompletedMs?: number;
  lastEventMs?: number;
  lastEvent?: string;
};

/** One judge call. All offsets are milliseconds from the start of model selection. */
export function codexJudgeTiming() {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let modelReadyMs: number | undefined;
  let run: Attempt | undefined;

  return {
    modelReady() {
      modelReadyMs = elapsed();
    },
    // An unavailable app-server can fall back to exec. Drop its events before preparing the fallback.
    starting(transport?: Transport) {
      run = transport ? { transport, runStartedMs: elapsed() } : undefined;
    },
    observe(e: CodexTurnEvent) {
      if (!run) return;
      const ms = elapsed();
      run.firstEventMs ??= ms;
      run.lastEventMs = ms;
      run.lastEvent = eventNames.has(e.type) ? e.type : 'unknown';
      if (e.type === 'item.completed' && e.item.type === 'agent_message') run.firstMessageMs ??= ms;
      if (e.type === 'turn.started') run.turnCompletedMs = undefined;
      if (e.type === 'turn.completed') run.turnCompletedMs = ms;
    },
    snapshot() {
      const stage = modelReadyMs === undefined ? 'model_lookup'
        : !run ? 'setup'
        : run.firstEventMs === undefined ? 'waiting_for_event'
        : run.turnCompletedMs === undefined ? 'turn' : 'after_turn';
      return { stage, elapsedMs: elapsed(), modelReadyMs, ...run };
    },
  };
}

export type CodexJudgeTiming = ReturnType<typeof codexJudgeTiming>;

/** Preserve Thread.run's final response and failure handling. A turn.completed event can
 * precede CLI exit, so keep consuming the stream until the SDK actually returns. */
export async function codexOneShotText(events: AsyncIterable<CodexTurnEvent>, path: Transport, timing?: CodexJudgeTiming): Promise<string> {
  let text = '';
  for await (const e of events) {
    timing?.observe(e);
    if (e.type === 'turn.started' && path === 'sdk') text = '';
    if (e.type === 'item.completed' && e.item.type === 'agent_message') text = e.item.text;
    if (e.type === 'turn.failed') throw new Error(e.error.message);
    // Exec can emit a recoverable error before a successful retry. The app-server treats it as fatal.
    if (e.type === 'error' && path === 'app-server') throw new Error(e.message);
  }
  return text;
}

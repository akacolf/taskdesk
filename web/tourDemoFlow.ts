// Pure state machine for the interactive onboarding demo flow (web/TourDemoFlow.tsx, #1233).
// Replaces the static explanation cards with a 4-step hands-on flow on a demo task:
//   1. Reply to an agent card (1)
//   2. Archive a finished task (E)
//   3. Snooze a task for Later (H)
//   4. Open the command palette (⌘K / Ctrl+K)

export type DemoStepId = 'reply' | 'archive' | 'later' | 'palette';

export const DEMO_STEPS: DemoStepId[] = ['reply', 'archive', 'later', 'palette'];

export type DemoTask = {
  id: string;
  title: string;
  kind: 'question' | 'done' | 'working';
  state: 'inbox' | 'working' | 'archived' | 'later';
};

export type DemoFlowState = {
  step: number;
  done: boolean;
  tasks: DemoTask[];
  paletteOpen: boolean;
  feedback: string | null;
  wrongKey: boolean;
};

export type DemoKeyInput = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
};

export function initialDemoState(): DemoFlowState {
  return {
    step: 0,
    done: false,
    tasks: [
      { id: 'pricing', title: 'Make the pricing page copy shorter and clearer.', kind: 'question', state: 'inbox' }, // i18n-ignore
      { id: 'signup', title: 'The signup button breaks on small phones, fix it.', kind: 'done', state: 'inbox' }, // i18n-ignore
      { id: 'report', title: 'Make the weekly report from our Linear bugs.', kind: 'question', state: 'inbox' }, // i18n-ignore
    ],
    paletteOpen: false,
    feedback: null,
    wrongKey: false,
  };
}

/** Current step id, or null once all 4 steps are done. */
export function currentDemoStep(state: DemoFlowState): DemoStepId | null {
  return state.done ? null : (DEMO_STEPS[state.step] ?? null);
}

/** Checks whether a keyboard event matches the current interactive step. */
export function matchDemoKey(step: DemoStepId, e: DemoKeyInput): 'match' | 'skip' | 'wrong' | 'ignore' {
  const k = e.key || '';
  if (k === 'Shift' || k === 'Meta' || k === 'Control' || k === 'Alt' || k === 'Tab' || k === 'Escape') return 'ignore';
  if (step === 'palette') {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && k.toLowerCase() === 'k') return 'match';
    if (!e.metaKey && !e.ctrlKey && !e.altKey && k.toLowerCase() === 's') return 'skip';
    return 'wrong';
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return 'ignore';
  const low = k.toLowerCase();
  if (low === 's') return 'skip';
  if (step === 'reply' && k === '1') return 'match';
  if (step === 'archive' && low === 'e') return 'match';
  if (step === 'later' && low === 'h') return 'match';
  return 'wrong';
}

/** Applies a completed step (via key press or click) and advances the demo flow. */
export function completeDemoStep(state: DemoFlowState): DemoFlowState {
  const step = currentDemoStep(state);
  if (!step) return state;

  let tasks = state.tasks;
  let paletteOpen = state.paletteOpen;
  let feedback: string | null = null;

  if (step === 'reply') {
    tasks = tasks.map((x) => (x.id === 'pricing' ? { ...x, kind: 'working', state: 'working' } : x));
    feedback = 'Answered. The agent goes on.';
  } else if (step === 'archive') {
    tasks = tasks.map((x) => (x.id === 'signup' ? { ...x, state: 'archived' } : x));
    feedback = 'Archived. Z to undo.';
  } else if (step === 'later') {
    tasks = tasks.map((x) => (x.id === 'report' ? { ...x, state: 'later' } : x));
    feedback = 'Snoozed for later.';
  } else if (step === 'palette') {
    paletteOpen = true;
    feedback = 'All keys done.';
  }

  const next = state.step + 1;
  const done = next >= DEMO_STEPS.length;
  return {
    step: done ? DEMO_STEPS.length - 1 : next,
    done,
    tasks,
    paletteOpen,
    feedback,
    wrongKey: false,
  };
}

/** Marks a wrong key press without advancing the flow. */
export function markWrongKey(state: DemoFlowState): DemoFlowState {
  return state.done ? state : { ...state, wrongKey: true, feedback: 'Not that one. Try again.' };
}

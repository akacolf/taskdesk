// The welcome tour's "Try the keys" screen (web/TourDemoFlow.tsx, #1233): instead of three cards to read, the person
// tries the four keys they use most on a demo inbox: 1 (or 2) answers a card, E archives a finished task, H puts one in
// Later, ⌘K (Ctrl+K outside the Mac) opens the command palette. Pure, so the rules are tested (tourDemoFlow.test.ts).
// Nothing here touches real tasks.

export type DemoStepId = 'reply' | 'archive' | 'later' | 'palette';

export const DEMO_STEPS: readonly DemoStepId[] = ['reply', 'archive', 'later', 'palette'];

export type DemoTask = {
  id: 'pricing' | 'signup' | 'report';
  title: string;
  /** What the demo row says about it: a question, done, or the agent works again after the answer. */
  kind: 'question' | 'done' | 'working';
  state: 'inbox' | 'archived' | 'later';
};

export type DemoFlowState = {
  /** Index of the step shown; equal to DEMO_STEPS.length once all four are done. */
  step: number;
  tasks: DemoTask[];
  paletteOpen: boolean;
  /** An English key (translated where it shows): what the last key did. */
  feedback: string | null;
  /** The last key was not the one asked for. */
  wrong: boolean;
};

export type DemoKeyInput = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean };

/** Which demo task each step acts on. */
export const STEP_TASK: Record<DemoStepId, DemoTask['id'] | null> = { reply: 'pricing', archive: 'signup', later: 'report', palette: null };

export function initialDemoState(): DemoFlowState {
  return {
    step: 0,
    tasks: [
      { id: 'pricing', title: 'Which price should the pricing page show?', kind: 'question', state: 'inbox' }, // i18n-ignore (English key, translated where it shows)
      { id: 'signup', title: 'Fix the signup button on small phones', kind: 'done', state: 'inbox' }, // i18n-ignore (English key, translated where it shows)
      { id: 'report', title: 'Weekly report from the bug tracker', kind: 'question', state: 'inbox' }, // i18n-ignore (English key, translated where it shows)
    ],
    paletteOpen: false,
    feedback: null,
    wrong: false,
  };
}

/** The step shown, or null once all four are done. */
export const currentDemoStep = (s: DemoFlowState): DemoStepId | null => DEMO_STEPS[s.step] ?? null;
export const demoDone = (s: DemoFlowState) => s.step >= DEMO_STEPS.length;

/**
 * What a key does on the step shown. `mac`: ⌘ holds app shortcuts there, Ctrl everywhere else (web/keys.ts modKey).
 * - `match`: the key the step asks for.
 * - `wrong`: another letter or digit (the demo says which key it wants).
 * - `pass`: anything else (Enter, ←, Backspace, Esc, S, modifiers alone, other shortcuts): the wizard's own keys
 *   (web/SetupShell.tsx footKey) handle it, so Back, Skip and Finish later work as on every screen.
 */
export function matchDemoKey(step: DemoStepId | null, e: DemoKeyInput, mac: boolean): 'match' | 'wrong' | 'pass' {
  if (!step) return 'pass';
  const k = (e.key || '').toLowerCase();
  const mod = mac ? !!e.metaKey : !!e.ctrlKey;
  if (step === 'palette' && mod && !e.altKey && !e.shiftKey && k === 'k') return 'match';
  if (e.metaKey || e.ctrlKey || e.altKey) return 'pass';
  if (k.length !== 1 || k === ' ' || k === 's') return 'pass';
  if (step === 'reply' && (k === '1' || k === '2')) return 'match';
  if (step === 'archive' && k === 'e' && !e.shiftKey) return 'match';
  if (step === 'later' && k === 'h' && !e.shiftKey) return 'match';
  return /^[a-z0-9]$/.test(k) ? 'wrong' : 'pass';
}

/** The step shown is done (by its key or a click): its task moves, and the next step shows. */
export function completeDemoStep(s: DemoFlowState): DemoFlowState {
  const step = currentDemoStep(s);
  if (!step) return s;
  let tasks = s.tasks;
  let paletteOpen = s.paletteOpen;
  let feedback: string;
  if (step === 'reply') {
    tasks = tasks.map((x) => (x.id === 'pricing' ? { ...x, kind: 'working' } : x));
    feedback = 'Answered. The agent goes on.'; // i18n-ignore (English key, translated where it shows)
  } else if (step === 'archive') {
    tasks = tasks.map((x) => (x.id === 'signup' ? { ...x, state: 'archived' } : x));
    feedback = 'Archived. Z brings it back.'; // i18n-ignore (English key, translated where it shows)
  } else if (step === 'later') {
    tasks = tasks.map((x) => (x.id === 'report' ? { ...x, state: 'later' } : x));
    feedback = 'In Later. It comes back when you want.'; // i18n-ignore (English key, translated where it shows)
  } else {
    paletteOpen = true;
    feedback = 'The palette finds every command.'; // i18n-ignore (English key, translated where it shows)
  }
  return { step: s.step + 1, tasks, paletteOpen, feedback, wrong: false };
}

/** A key that was not the one asked for: the flow stays, the demo says which key it wants. */
export function markWrongKey(s: DemoFlowState): DemoFlowState {
  return demoDone(s) ? s : { ...s, wrong: true, feedback: null };
}

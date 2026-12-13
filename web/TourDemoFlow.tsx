// The welcome tour's "Try the keys" screen (#1233): a small demo inbox where the person tries the four keys they use
// most (1 answers a card, E archives, H puts a task in Later, ⌘K / Ctrl+K opens the palette) instead of reading about
// them. Only the content: the wizard (web/Onboarding.tsx) owns the state, the keys and the footer, so Back, Skip,
// Finish later and Esc work as on every screen and no key reaches the app behind the tour. Every step can be clicked
// too (a phone has no keys). The rules are in web/tourDemoFlow.ts.
import { Badge, Button, Kbd } from './ui/parts.tsx';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { keyText } from './keys.ts';
import { DEMO_STEPS, STEP_TASK, currentDemoStep, demoDone, type DemoFlowState, type DemoStepId } from './tourDemoFlow.ts';

/** Each step: its key (as the Mac writes it; Kbd and keyText show Ctrl+K elsewhere), its short name and what it asks. */
export const DEMO_COPY: Record<DemoStepId, { key: string; name: string; ask: string }> = {
  // i18n-ignore (English keys, translated where they show)
  reply: { key: '1', name: 'Reply', ask: 'An agent has a question. Its card waits in Needs you: press 1 or 2 to answer.' },
  // i18n-ignore (English keys, translated where they show)
  archive: { key: 'E', name: 'Archive##verb', ask: 'This task is done. Press E to archive it, and it leaves your list.' },
  // i18n-ignore (English keys, translated where they show)
  later: { key: 'H', name: 'Later', ask: 'Not now? Press H to put a task in Later. It comes back when you want.' },
  // i18n-ignore (English keys, translated where they show)
  palette: { key: '⌘K', name: 'Palette', ask: 'Press {key} for the command palette: every command, setting and task in one search.' },
};

/** The lede of the screen: what the step shown asks, or the summary once all four are done. */
export function demoLede(s: DemoFlowState, tr: ReturnType<typeof useT>): string {
  const step = currentDemoStep(s);
  const palette = keyText(DEMO_COPY.palette.key);
  if (!step) return tr('That’s it: 1, E, H and {key}. The ? key lists all the others.', { key: palette });
  return tr(DEMO_COPY[step].ask, { key: palette });
}

export function TourDemoFlow({ state, onStep }: { state: DemoFlowState; onStep: () => void }) {
  const tr = useT();
  const step = currentDemoStep(state);
  const done = demoDone(state);
  const active = step ? STEP_TASK[step] : null;
  const inbox = state.tasks.filter((x) => x.state === 'inbox');
  const want = step ? keyText(DEMO_COPY[step].key) : '';

  return (
    <div className="tdf">
      <ol className="tdf-keys" aria-label={tr('Keys to try')}>
        {DEMO_STEPS.map((id, i) => {
          const is = i < state.step ? 'done' : i === state.step ? 'now' : 'todo';
          return (
            <li key={id} className={`tdf-key is-${is}`} aria-current={is === 'now' ? 'step' : undefined}>
              {is === 'done' ? <I.check /> : <Kbd>{DEMO_COPY[id].key}</Kbd>}
              <span>{tr(DEMO_COPY[id].name)}</span>
              {is === 'done' && <span className="sr-only">{tr('done')}</span>}
            </li>
          );
        })}
      </ol>

      <div className="tdf-frame" aria-label={tr('Demo inbox')}>
        <div className="tdf-head">
          <span>{tr('Needs you')}</span>
          <span className="tdf-demo">{tr('Demo')}</span>
        </div>
        {inbox.length === 0 ? (
          <p className="tdf-empty">{tr('Nothing needs you. Your agents have it.')}</p>
        ) : (
          <ul className="tdf-rows">
            {inbox.map((task) => (
              <li key={task.id} className={`tdf-row ${task.id === active ? 'on' : ''}`}>
                <span className="tdf-row-title">{tr(task.title)}</span>
                {task.kind === 'working' ? (
                  <Badge tone="now" size="sm">{tr('Working')}</Badge>
                ) : task.kind === 'done' ? (
                  <Badge tone="ok" size="sm">{tr('Done')}</Badge>
                ) : (
                  <Badge size="sm">{tr('Question')}</Badge>
                )}
              </li>
            ))}
          </ul>
        )}

        {step === 'reply' && (
          <div className="tdf-card">
            <p className="tdf-card-title">{tr('Which price should the pricing page show?')}</p>
            <div className="tdf-opts">
              <Button size="sm" kbd="1" onClick={onStep}>{tr('$29 per month')}</Button>
              <Button size="sm" kbd="2" onClick={onStep}>{tr('$39 per month')}</Button>
            </div>
          </div>
        )}
        {step === 'archive' && (
          <div className="tdf-card">
            <p className="tdf-card-title">{tr('Done: the signup button works on small phones now.')}</p>
            <div className="tdf-opts">
              <Button size="sm" kbd="E" onClick={onStep}>{tr('Archive##verb')}</Button>
            </div>
          </div>
        )}
        {step === 'later' && (
          <div className="tdf-card">
            <p className="tdf-card-title">{tr('Should the weekly report include closed bugs?')}</p>
            <div className="tdf-opts">
              <Button size="sm" kbd="H" onClick={onStep}>{tr('Later')}</Button>
            </div>
          </div>
        )}
        {(step === 'palette' || done) && (
          <div className={`tdf-palette ${state.paletteOpen ? 'open' : ''}`}>
            {state.paletteOpen ? (
              <>
                <div className="tdf-palette-bar">
                  <I.search />
                  <span>{tr('Type a command…')}</span>
                </div>
                <ul className="tdf-rows">
                  <li className="tdf-row on">
                    <span className="tdf-row-title">{tr('New task')}</span>
                    <Kbd>C</Kbd>
                  </li>
                  <li className="tdf-row">
                    <span className="tdf-row-title">{tr('Keyboard')}</span>
                    <Kbd>?</Kbd>
                  </li>
                  <li className="tdf-row">
                    <span className="tdf-row-title">{tr('Welcome tour')}</span>
                  </li>
                </ul>
              </>
            ) : (
              <div className="tdf-opts">
                <Button size="sm" kbd={DEMO_COPY.palette.key} onClick={onStep}>{tr('Open the palette')}</Button>
              </div>
            )}
          </div>
        )}
      </div>

      <p className={`tdf-feedback ${state.wrong ? 'warn' : 'ok'}`} role="status" aria-live="polite">
        {state.wrong ? tr('Not that key. Press {key} for this one.', { key: want }) : state.feedback ? tr(state.feedback) : null}
      </p>
    </div>
  );
}

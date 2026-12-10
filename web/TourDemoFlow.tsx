// Interactive guided demo flow for the welcome tour (#1233): lets the person try the four core actions on a live
// demo task (reply with 1, archive with E, Later with H, command palette with ⌘K / Ctrl+K) instead of reading text pages.
import { useEffect, useState } from 'react';
import { I } from './icons.tsx';
import { Button } from './ui.tsx';
import { useT } from './i18n.ts';
import { DEMO_STEPS, completeDemoStep, currentDemoStep, initialDemoState, markWrongKey, matchDemoKey, type DemoStepId } from './tourDemoFlow.ts';

const onMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent);

const STEP_COPY: Record<DemoStepId, { title: string; prompt: string; key: string; action: string }> = {
  reply: {
    title: 'Reply to an agent card', // i18n-ignore
    prompt: 'When an agent has a question, its task moves to Needs you. Press 1 to pick the recommended answer.', // i18n-ignore
    key: '1',
    action: 'Pick option 1', // i18n-ignore
  },
  archive: {
    title: 'Archive a finished task', // i18n-ignore
    prompt: 'When a task is done, press E to archive it out of your inbox.', // i18n-ignore
    key: 'E',
    action: 'Archive', // i18n-ignore
  },
  later: {
    title: 'Snooze for later', // i18n-ignore
    prompt: 'Not ready for a task yet? Press H to move it to Later.', // i18n-ignore
    key: 'H',
    action: 'Later', // i18n-ignore
  },
  palette: {
    title: 'Jump anywhere with the command palette', // i18n-ignore
    prompt: 'Press the shortcut below to open the command palette from anywhere in Taskdesk.', // i18n-ignore
    key: onMac ? '⌘K' : 'Ctrl+K',
    action: 'Open palette', // i18n-ignore
  },
};

export function TourDemoFlow({
  firstRun,
  onDone,
  onBack,
  onSkip,
}: {
  firstRun: boolean;
  onDone: () => void;
  onBack?: () => void;
  onSkip: () => void;
}) {
  const tr = useT();
  const [state, setState] = useState(initialDemoState);
  const step = currentDemoStep(state);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (state.done) {
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }
        return;
      }
      if (!step) return;
      const result = matchDemoKey(step, e);
      if (result === 'ignore') return;
      e.preventDefault();
      e.stopPropagation();
      if (result === 'skip') onSkip();
      else if (result === 'match') setState((s) => completeDemoStep(s));
      else setState((s) => markWrongKey(s));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [state.done, step, onDone, onSkip]);

  const activeId = step === 'reply' ? 'pricing' : step === 'archive' ? 'signup' : step === 'later' ? 'report' : null;
  const inboxTasks = state.tasks.filter((x) => x.state === 'inbox');
  const copy = step ? STEP_COPY[step] : null;

  return (
    <div className="tdf">
      <p className="tour-eyebrow">
        {state.done
          ? tr('All keys done.')
          : tr('Practice · {n} of {total}', { n: state.step + 1, total: DEMO_STEPS.length })}
      </p>
      <h1>{copy ? tr(copy.title) : tr('Your hands stay on the keyboard.')}</h1>
      <p className="tour-lede">
        {copy
          ? tr(copy.prompt)
          : tr('That’s the basics: {keys}.', { keys: onMac ? '1, E, H, ⌘K' : '1, E, H, Ctrl+K' })}
      </p>

      <div className="tdf-frame" aria-label={tr('Demo inbox')}>
        <div className="tdf-list">
          <div className="tdf-head">{tr('Demo inbox')}</div>
          {inboxTasks.length === 0 ? (
            <div className="tdf-empty">{tr('Nothing needs you. Your agents have it.')}</div>
          ) : (
            inboxTasks.map((task) => (
              <div key={task.id} className={`tdf-row ${task.id === activeId ? 'on' : ''}`}>
                <span className="tdf-row-title">{tr(task.title)}</span>
                <span className="tdf-badge">{task.kind === 'done' ? tr('done') : tr('question')}</span>
              </div>
            ))
          )}
        </div>

        <div className="tdf-detail">
          {step === 'reply' && (
            <div className="tdf-card">
              <div className="tdf-card-eyebrow">{tr('Question')}</div>
              <div className="tdf-card-title">{tr('Make the pricing page copy shorter and clearer.')}</div>
              <button type="button" className="tdf-opt on" onClick={() => setState((s) => completeDemoStep(s))}>
                <kbd>1</kbd> <span>{tr('For example: $29 per month')}</span>
              </button>
            </div>
          )}

          {step === 'archive' && (
            <div className="tdf-card">
              <div className="tdf-card-eyebrow">{tr('done')}</div>
              <div className="tdf-card-title">{tr('The signup button breaks on small phones, fix it.')}</div>
              <button type="button" className="tdf-opt on" onClick={() => setState((s) => completeDemoStep(s))}>
                <kbd>E</kbd> <span>{tr('Archive')}</span>
              </button>
            </div>
          )}

          {step === 'later' && (
            <div className="tdf-card">
              <div className="tdf-card-eyebrow">{tr('question')}</div>
              <div className="tdf-card-title">{tr('Make the weekly report from our Linear bugs.')}</div>
              <button type="button" className="tdf-opt on" onClick={() => setState((s) => completeDemoStep(s))}>
                <kbd>H</kbd> <span>{tr('Later')}</span>
              </button>
            </div>
          )}

          {(step === 'palette' || state.done) && (
            <div className={`tdf-palette ${state.paletteOpen ? 'open' : ''}`}>
              <div className="tdf-palette-bar">
                <I.search />
                <span>{state.paletteOpen ? tr('Type a command…') : tr('Press {keys} on your keyboard.', { keys: STEP_COPY.palette.key })}</span>
                {!state.paletteOpen && (
                  <button type="button" className="tdf-opt-inline" onClick={() => setState((s) => completeDemoStep(s))}>
                    <kbd>{STEP_COPY.palette.key}</kbd>
                  </button>
                )}
              </div>
              {state.paletteOpen && (
                <div className="tdf-palette-items">
                  <div className="tdf-palette-row on"><span>{tr('New task')}</span><kbd>C</kbd></div>
                  <div className="tdf-palette-row"><span>{tr('Keyboard')}</span><kbd>?</kbd></div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {state.feedback && (
        <p className={`tdf-feedback ${state.wrongKey ? 'warn' : 'ok'}`} role="status">
          {tr(state.feedback)}
        </p>
      )}

      {state.done && firstRun && (
        <p className="tour-note">
          {tr('Nightly care is on: every night an agent checks that Taskdesk runs well and fixes what it can. Settings › Care can pause it.')}
        </p>
      )}

      <div className="tour-foot">
        {onBack ? (
          <Button variant="ghost" onClick={onBack} kbd="←">
            {tr('Back')}
          </Button>
        ) : (
          <span />
        )}
        {state.done ? (
          <Button variant="primary" onClick={onDone} kbd="↵">
            {firstRun ? tr('Open Taskdesk') : tr('Continue')}
          </Button>
        ) : (
          <div className="tdf-actions">
            <Button variant="ghost" onClick={onSkip} kbd="S">
              {tr('Skip practice')}
            </Button>
            {copy && (
              <Button variant="primary" onClick={() => setState((s) => completeDemoStep(s))} kbd={copy.key}>
                {tr(copy.action)}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

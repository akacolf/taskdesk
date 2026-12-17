// Drive my screen (server/screenhold.ts, #4552) in the web and desktop app: the chat's banner while its agent may
// drive the computer's screen, and the desktop app's sign with its watch of the person's own input (electron/
// screensign.cjs), whose reports go to the server, and its agent pointer where each of the agent's calls lands. A browser tab has no sign: the server then lets nothing through.
import { useEffect } from "react";
import { api, type Task } from "./api.ts";
import { t as tr, useT } from "./i18n.ts";
import { screenState } from "./screen.ts";
import { Button } from "./ui.tsx";

type ScreenPoint = { x: number; y: number; act: string };
type DesktopScreen = {
  screenSign?: (s: { text: string; pointer?: string } | null) => Promise<boolean>;
  screenPointer?: (p: ScreenPoint) => Promise<boolean>;
  onScreenInput?: (cb: (agoMs: number | null, away?: boolean) => void) => () => void;
};

/** The server's `screen-pointer` (server/screenhold.ts callStart): where a call of the agent lands, from App.tsx. */
export const SCREEN_POINTER_EVENT = "taskdesk:screen-pointer";
const desktop = (): DesktopScreen | undefined => (typeof window === "undefined" ? undefined : (window as Window & { taskdeskApp?: DesktopScreen }).taskdeskApp);

const flash = (text: string) => window.dispatchEvent(new CustomEvent("taskdesk:flash", { detail: text }));
const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Start, stop or resume a chat's hold (the person's click: ⌥D, ⌘K, the banner, the phone's chat menu). */
export function setScreen(t: Pick<Task, "id">, body: { on?: boolean; resume?: boolean }) {
  return api
    .screen(t.id, body)
    .then(() => flash(body.resume ? tr("Drive my screen resumed") : body.on ? tr("Drive my screen on: the agent may use your pointer and keys while you watch") : tr("Drive my screen off")))
    .catch((e) => flash((e as Error).message));
}

/**
 * The desktop app on this computer shows the sign while `held` (the person's chat with a hold) is not paused, and
 * passes the person's input on. Nothing in a browser tab.
 */
export function useScreenWatch(held: Pick<Task, "id" | "screen"> | null) {
  const id = held?.id ?? null;
  const live = !!held?.screen && !held.screen.paused;
  useEffect(() => {
    const app = desktop();
    if (!app?.screenSign || !app.onScreenInput || !id || !live) return;
    void app.screenSign({ text: tr("An agent drives this screen · move the mouse or press a key to take over"), pointer: tr("Agent") }).catch(() => {});
    const off = app.onScreenInput((agoMs, away) => void api.screen(id, { watch: true, inputAgoMs: agoMs, ...(away ? { away: true } : {}) }).catch(() => {}));
    // The agent pointer: this chat's calls only.
    const onPoint = (e: Event) => {
      const m = (e as CustomEvent<{ taskId?: string } & ScreenPoint>).detail;
      if (m?.taskId === id) void app.screenPointer?.({ x: m.x, y: m.y, act: m.act }).catch(() => {});
    };
    window.addEventListener(SCREEN_POINTER_EVENT, onPoint);
    return () => {
      off();
      window.removeEventListener(SCREEN_POINTER_EVENT, onPoint);
      void app.screenSign?.(null).catch(() => {});
    };
  }, [id, live]);
}

/** The chat's banner while it holds the screen. */
export function ScreenBanner({ task }: { task: Task }) {
  const tr = useT();
  const state = screenState(task);
  if (state === "off") return null;
  return (
    <div className="screen-banner" role="status">
      <span>
        {state === "paused"
          ? tr("You took over your screen. The agent waits until you resume.")
          : state === "unwatched"
            ? tr("Drive my screen is on. Open the Taskdesk desktop app on your computer: it shows the sign and gives you control back. Until then the agent stays in the background.")
            : tr("The agent drives your screen until {time}. Move the mouse or press a key to take over.", { time: timeOf(task.screen!.until) })}
      </span>
      <div className="screen-banner-acts">
        {state === "paused" && (
          <Button variant="primary" size="sm" onClick={() => void setScreen(task, { resume: true })}>
            {tr("Resume")}
          </Button>
        )}
        <Button size="sm" kbd="⌥D" tip={tr("Stop driving my screen · ⌥D")} onClick={() => void setScreen(task, { on: false })}>
          {tr("Stop")}
        </Button>
      </div>
    </div>
  );
}

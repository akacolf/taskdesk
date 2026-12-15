// The one-time switch of a computer to the bound key (web/bindswitch.ts has the rules, docs/logins.md "Bound to the
// signed helper"). One dialog for every way in: the prompt at the app's start on that computer, the sidebar notice,
// ⌘K and Settings › Passwords and keys › Your devices › Bind key. First it says what changes and what happens; "Switch
// now" then runs the whole move: the vaults only that computer holds go to the phone, the new bound key (Touch ID
// there), and the phone pairs again. Each step shows its state; an error shows plainly with Try again.
import { useCallback, useEffect, useRef, useState } from "react";
import { Surface } from "./surface.tsx";
import { Button, Dot, Notice, SkeletonRows, type DotTone } from "./ui.tsx";
import { api, type PwComputer } from "./api.ts";
import { nextRun, switchDone, switchSteps, type Step } from "./bindswitch.ts";
import { useT } from "./i18n.ts";
import { inOverlay } from "./typing.ts";

type Tr = ReturnType<typeof useT>;

/** Settings' Bind key opens the one dialog the app holds (App.tsx), straight at the steps. */
export const BIND_SWITCH = "taskdesk:bind-switch";
/** The dialog closed: Your devices loads again. */
export const BIND_SWITCH_CLOSED = "taskdesk:bind-switch-closed";
export const openBindSwitch = (c: { mac: string | null; host: string }) => window.dispatchEvent(new CustomEvent(BIND_SWITCH, { detail: { mac: c.mac, host: c.host } }));

const TONE: Record<Step["state"], DotTone> = { done: "ok", now: "info", next: "muted", blocked: "warn", skip: "muted" };

function stepTitle(tr: Tr, s: Step): string {
  if (s.id === "give") return s.n === 1 ? tr("Give your phone the vault only this computer holds") : s.n ? tr("Give your phone the {n} vaults only this computer holds", { n: s.n }) : tr("No vault lives only on this computer");
  if (s.id === "bind") return tr("Make the new key, bound to Taskdesk's signed helper");
  return tr("Pair your phone with this computer again");
}

function stepNote(tr: Tr, s: Step, host: string): string {
  if (s.state === "skip") return tr("No phone holds your vaults: nothing to pair");
  if (s.state === "done") return s.id === "give" ? (s.n ? tr("Your phone has them") : tr("Nothing to move")) : s.id === "bind" ? tr("Done: only Taskdesk's signed helper can use the new key") : tr("Linked: your phone shows the same vaults again");
  if (s.state === "blocked") {
    if (s.why === "offline") return tr("{host} is offline: open Taskdesk there", { host });
    if (s.why === "no-phone") return tr("They would be lost with the old key. Set up Passwords in the phone app first, then pair the phone with this computer (on the phone: Settings › Your computer › Link with your computer)");
    return tr("Pair your phone with this computer first (on the phone: Settings › Your computer › Link with your computer), then they go over");
  }
  if (s.state === "next") return tr("After the step above");
  if (s.id === "give") return tr("Approve with Touch ID on this computer");
  if (s.id === "bind") return tr("Touch ID on this computer");
  return tr("On your phone: Settings › Your computer › Link with your computer (or “Approve on this phone instead”). Check that the code is the same on both, then confirm here");
}

/** The switch for one computer (`mac`, its channel id; `host` names it until the first load). `flow`: start right at
 *  the steps (Settings' Bind key, the sidebar's Switch now); else the explanation first, with Switch now and Later. */
export function BindSwitchDialog({ mac, host, flow = false, onLater, onClose, flash }: { mac: string | null; host: string; flow?: boolean; onLater?: () => void; onClose: () => void; flash?: (t: string) => void }) {
  const tr = useT();
  const [running, setRunning] = useState(flow);
  const [c, setC] = useState<PwComputer | null>(null);
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState<"give" | "bind" | null>(null);
  const [error, setError] = useState("");
  // A step the flow ran by itself is not run again by itself after an error (Try again does).
  const tried = useRef(new Set<string>());
  const load = useCallback(
    () =>
      api
        .passwordSwitch()
        .then((r) => {
          setPhone(!!r.phone);
          const found = (r.computers ?? []).find((x) => (mac ? x.mac === mac : x.host === host));
          if (found) setC(found);
        })
        .catch((e) => setError((e as Error).message)),
    [mac, host],
  );
  useEffect(() => void load(), [load]);
  // While the steps run, the state comes back every few seconds (the phone's pairing, an approval on the computer).
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 3_000);
    return () => clearInterval(t);
  }, [running, load]);
  const steps = c ? switchSteps(c, phone) : null;
  const done = !!steps && switchDone(steps);
  const name = c?.host ?? host;
  const run = useCallback(
    (id: "give" | "bind") => {
      if (!c) return;
      tried.current.add(id);
      setBusy(id);
      setError("");
      const p = id === "give" ? api.computerShare(c.mac).then((r) => (r.error ? Promise.reject(new Error(r.error)) : r)) : api.computerSetUp(true, c.mac);
      p.then(() => load())
        .catch((e) => setError((e as Error).message))
        .finally(() => setBusy(null));
    },
    [c, load],
  );
  // The flow runs the computer's steps by itself, one after the other.
  const auto = running && steps && !busy && !error ? nextRun(steps) : null;
  useEffect(() => {
    if (auto && !tried.current.has(auto)) run(auto);
  }, [auto, run]);
  useEffect(() => {
    if (done && running) flash?.(tr("{host} uses the bound key now.", { host: name }));
  }, [done, running]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = () => {
    const id = steps ? nextRun(steps) : null;
    if (id) run(id);
    else (setError(""), void load());
  };
  const later = () => (onLater ?? onClose)();
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (inOverlay(e) && !(e.target as Element | null)?.closest?.(".bind-switch")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!busy) (running ? onClose() : later());
      } else if (e.key === "Enter" && !running && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRunning(true);
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });
  const only = c?.onlyHere ?? 0;
  return (
    <Surface onClose={() => !busy && (running ? onClose() : later())} className="bind-switch" aria-label={tr("Security switch for {host}", { host: name })}>
      <div className="mpage-head">
        <h2>{tr("A one-time security switch for {host}", { host: name })}</h2>
      </div>
      {!running ? (
        <div className="bind-intro">
          <p>{tr("Taskdesk keeps the key for your vaults on this computer in a safer way now. Today it is kept in a file, so another program running as you could use it with a helper of its own.")}</p>
          <p>
            <strong>{tr("What changes:")}</strong> {tr("a new key in this Mac's Secure Enclave, bound to Taskdesk's signed helper. No other program on this computer can read or use it, also not an agent with a shell here.")}
          </p>
          <p>
            <strong>{tr("What happens:")}</strong> {only === 1 ? tr("first the vault only this computer holds goes to your phone, so it is not lost. Then Touch ID once here, and you pair your phone with this computer again.") : only ? tr("first the {n} vaults only this computer holds go to your phone, so none is lost. Then Touch ID once here, and you pair your phone with this computer again.", { n: only }) : tr("Touch ID once here, then you pair your phone with this computer again.")} {tr("Everything switches in one go, so no old key stays behind.")}
          </p>
        </div>
      ) : (
        <ol className="bind-steps">
          {(steps ?? []).map((s) => (
            <li key={s.id} className={`bind-step ${s.state}`}>
              <Dot tone={TONE[s.state]} pulse={busy === s.id || (s.state === "now" && s.id === "pair")} label={s.state} />
              <div>
                <div className="bind-step-title">{stepTitle(tr, s)}</div>
                <div className="muted small">{busy === s.id ? tr("Waiting for Touch ID on {host}…", { host: name }) : stepNote(tr, s, name)}</div>
              </div>
            </li>
          ))}
          {!steps && <li><SkeletonRows rows={3} /></li>}
        </ol>
      )}
      {done && running && <Notice tone="info" inline>{tr("Done: {host} uses the bound key, and no old key is left.", { host: name })}</Notice>}
      {error && (
        <Notice tone="danger" inline>
          {error}
        </Notice>
      )}
      <div className="dialog-bar">
        {!running ? (
          <>
            <Button variant="ghost" kbd="esc" onClick={later} tip={tr("Asks again the next time Taskdesk starts")}>
              {tr("Later")}
            </Button>
            <Button variant="primary" kbd="↵" onClick={() => setRunning(true)} tip={tr("Moves everything to the bound key in one go")}>
              {tr("Switch now")}
            </Button>
          </>
        ) : (
          <>
            {error && (
              <Button variant="outline" disabled={!!busy} onClick={retry}>
                {tr("Try again")}
              </Button>
            )}
            <Button variant={done ? "primary" : "ghost"} kbd="esc" disabled={!!busy} onClick={onClose} tip={done ? undefined : tr("The rest waits: Settings › Passwords and keys › Your devices, or the sidebar, goes on from here")}>
              {done ? tr("Done") : tr("Close")}
            </Button>
          </>
        )}
      </div>
    </Surface>
  );
}

---
paths:
  - "kit/lib/screenhold.mjs"
  - "kit/test/screenhold.test.mjs"
  - "server/screenhold.ts"
  - "server/screenhold.test.ts"
  - "electron/screensign.cjs"
  - "electron/screensign.test.cjs"
  - "web/ScreenBanner.tsx"
  - "web/screen.ts"
  - "web/css/screen-banner.css"
---

Drive my screen (#4552, a scoped first version): the person lets ONE chat's agent use their computer's real pointer, keys and window order while they watch. Everything else stays background-only (`cua-background`).

- **The rule** (`kit/lib/screenhold.mjs`, pure, `kit/test/screenhold.test.mjs`): `holdBlocked` (paused, past `until` = 20 min, 5 min without a foreground call, or the desktop app has not reported in the last 4 s), `sensitiveTarget` (bundle ids, app and window names of password, sign-in, payment and settings windows on macOS, Windows and Linux, also inside `run_steps`/`run_script`; only the keys that name an app or window, never typed text), `personInput` (input during an agent call or within 2 s after it, or after the start, is not the person's). Shared by Taskdesk's `cua_mac`/`cua_pc` proxy and the kit hook `cua-background` (sessions on the Mac itself read `<data>/screen-hold.json` and note each foreground call's start in `<data>/screen-hold-calls/<task>`).
- **The holds** (`server/screenhold.ts`, `server/screenhold.test.ts`): on the task as `Task.screen` `{since, until, paused, watched}`, so every app sees it with the task; one per person (a new one ends the old, "moved"). `POST /api/tasks/:id/screen` with `{on}`, `{resume}` or `{watch, inputAgoMs}` (`routes/tasks.ts`): the person's own and the owner's only (agents 403, like `routes/mac.ts`); the phone listener allows it (`TASK_ACTIONS`). Ends by itself: the turn ends after it ran (`sawBusy`), a card opens that was not open at the start (`asking`), time, idle, archive; at every start (`startScreenHolds`). Activity rows `act: 'screen'` (icon `visual`, server texts translated in `web/i18n/*/server.ts` and the phones' `*-server.json`).
- **The proxy** (`mcpproxy.ts`): the Cua proxy gets `task` (`runner.ts`); a call `realPointerUse` refuses goes through only when `holdDecision` says so; every call of a holding task counts as busy (`callStart`/`callEnd`); the first result in a live hold carries `holdNote` (the agent learns it may drive). Agent text in `server/prompts.ts` and the refusal (`refusalText`) name the mode.
- **The desktop app** (`electron/screensign.cjs`, tested; `screen:sign` in `main.cjs`, preload `screenSign`/`onScreenInput`, every platform): a click-through, always-on-top frame with a label (the `warn` token, kept out of screenshots with `setContentProtection`), and every 250 ms the system idle time and the cursor; reports go to the page about once a second (null: watched, no input) and at once on input, at its earliest time. The page (`useScreenWatch` in `web/ScreenBanner.tsx`, from `App.tsx`) shows the sign while the person's chat holds the screen unpaused and posts the reports; it goes with the main window. A browser tab has no sign, so nothing passes there (`unwatched`).
- **Clients**: web banner in the chat (`ScreenBanner`, `web/css/screen-banner.css`), ⌥D and ⌘K "Drive my screen" / "Stop driving my screen" / "Resume driving my screen" (`task.screen` in `keymap.data.ts`); iPhone and Android: the chat menu (`setScreen` in `Store.swift`, `ChatMenu.drivesScreen` in `ChatExtras.kt`); `chat.screen` in `web/interface.actions.json`.
- **Known limits** (first version): a desktop-scoped pixel click names no app, so `sensitiveTarget` cannot see where it lands (macOS secure input still keeps synthetic events out of password prompts); every desktop app of the person shows the sign and reports, also one on another computer than the driven one; input within 2 s of the agent's own call is not told apart from it.

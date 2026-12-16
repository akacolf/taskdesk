---
paths:
  - "web/toolitem.ts"
  - "web/toolitem.test.ts"
  - "web/toolgroup.ts"
  - "web/toolgroup.test.ts"
  - "web/toolgroup.cases.json"
  - "web/toolargs.cases.json"
  - "web/ToolSteps.tsx"
  - "web/css/tool-steps.css"
  - "web/i18n/de/tools.ts"
  - "server/toolitem.test.ts"
  - "ios/Taskdesk/ToolSteps.swift"
  - "ios/TaskdeskTests/ToolStepsTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ToolGroups.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/ToolSteps.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/ToolGroupsTest.kt"
---

The agent's steps in the chat (one item model for every engine).

- `web/toolitem.ts` (pure, shared by server and web): `toolItem(ev)` gives every tool event `act` (command, read, edit, search, web, browser, computer, agent, skill, plan, tool), `label` (English), `labelKey` + `labelVars` (+ `labelSub` for `{sub}`) so each client translates it, `icon` (a name, each client maps it) and `source` (`{name}` of the integration: "Linear", "Computer", "Taskdesk"). Never throws, never JSON on a label; typing tools never show the typed text (passwords). Claude in Chrome's and computer use's one `computer` tool reads as its `action` (`left_click` "Clicked in the page", `screenshot`, `type`, `key`), not "Used the browser: computer". Shell commands are unwrapped (`bash -lc`, `cd x &&`, `sudo`, env, `set -e`), paths tildified, labels cut at `LABEL_MAX` without splitting an emoji. Every label key is in `TOOL_LABEL_KEYS`, and `web/toolitem.test.ts` checks German for each on web, iOS and Android.
- Server: `addEvent` sets the fields, `patchEvent` relabels when name/input/file change, `normalizeEvent` backfills older stored events at read time (the stored file stays as it was). `server/mobile.ts` `slimEvents` sends the phones the item model plus `kv` (the opened step's lines `{k, v, d, label}`, max 30, each value 240), `cmd`, `result` (1500) and `running`. The runner's and Antigravity's JSON summary fallbacks use the label too.
- Opened step (`toolArgs`): never JSON. Plain values on the key's line, a list of plain values joined, objects and other lists as a heading line with their parts indented (depth `d`, to `ARG_DEPTH_MAX`, then "…"; at most `ARG_ROWS_MAX` lines, then "…"), empty values (`null`, `""`, `[]`, `{}`, `observe: {}`) left out. A step list (`[{tool, args}]`, cua_mac's run_steps) gives one line per step with that step's own `label` (the same rules by the parent's tool family; a typing sub-step may say what it typed, `Typed “{text}”`, since the opened step shows its arguments anyway; the closed line never). A click known only by a `uid`/`ref` reads "Clicked in the page"; the uid shows only opened. Each client turns rows into lines with `argLine`/`rowLine` and runs `web/toolargs.cases.json`.
- Group line (`web/toolgroup.ts`): the two kinds with the most steps (ties by `KIND_ORDER`), then "and N more"; integrations read "Used <name>"; one step shows that step; a live group shows the newest step's label, shimmering. iOS `ToolSteps.swift` and Android `ToolGroups.kt` port it; all three run `web/toolgroup.cases.json` (change them together).
- Clients: web `web/ToolSteps.tsx` (`ToolGroup`, `ToolRow`, `StepDetail`: key/value args, then `$ command`, then the output; Copy gives the input as JSON), iOS `ToolSteps.swift` (`ToolGroup` in `TaskDetailView`), Android `ui/ToolSteps.kt` (runs of tool and command rows collapse in `ChatScreen` through `ToolGroups.runs`/`collapse`).

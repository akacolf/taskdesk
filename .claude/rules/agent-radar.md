---
paths:
  - "server/radar.ts"
  - "server/radar.test.ts"
  - "server/routes/radar.ts"
  - "web/radar.ts"
  - "web/radar.test.ts"
  - "web/AgentRadar.tsx"
  - "web/css/radar.css"
  - "web/i18n/de/radar.ts"
---

Agent Radar & Task X-Ray (`#/radar`, `#/radar/<taskId>`, `G X`, ⌘K "Agent Radar: collisions, topology and X-Ray", ⌘K "Task X-Ray: inspect this task"):

- **Server forensics (`server/radar.ts`, tested in `server/radar.test.ts`):** Pure analysis over `Task[]` + `ChatEvent[]`. Normalizes file paths against each task's `cwd`, detects cross-task file collisions (`critical` when >=2 active tasks are working on the same file or >=1 is working on the same branch; `warning` on same branch; `watch` otherwise), shared directory hotspots, causal lineage edges (`spawn` via `parentTaskId`/`done.newTaskIds`, `mail` via `user.fromTask`, `split`/`merge` via `activity.ref`, and `collision` edges), execution rhythm timelines (`activeMs` vs `waitMs`), anomaly/loop detectors (`error-burst`, `file-thrash`, `compaction-pressure`, `human-bottleneck`, `cost-spike`), and deterministic `0–100` health scores.
- **API (`server/routes/radar.ts`):** `GET /api/radar?archived=1&limit=60` and `GET /api/radar/task/:id`, scoped with `can(ctx, task, 'read')` for multiplayer isolation.
- **Web UI (`web/AgentRadar.tsx`, `web/radar.ts`, `web/css/radar.css`):** Lazy-loaded page with Collisions (including 1-click "Warn agent" via `api.reply`), interactive SVG Causal & Collision Topology Graph (`layoutRadarGraph`, tested in `web/radar.test.ts`), Anomalies, All tasks, and a sticky Task X-Ray inspector.

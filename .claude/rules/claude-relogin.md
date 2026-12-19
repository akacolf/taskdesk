---
paths:
  - "server/relogin.ts"
  - "server/relogin.test.ts"
---

Automatic agent-driven re-login tasks and prompts (Chrome accessibility for Claude, device-code for Codex) are retired.
Logins are kept fresh by `server/auth/refresh.ts` (`claudelogin.ts`, `codexfresh.ts`, `agyfresh.ts`). When a refresh
token approaches expiry (`EXPIRING_SOON_MS` = 7 days) or hits a terminal refusal (`refreshService.refusedNow`), the AI
providers page, Account Switcher, and in-chat banner show a proactive warning and a one-click browser "Sign in again"
button.

`server/relogin.ts` retains only the read-only target exclusion helpers (`codexReloginTargets`, `blocksReloginProvider`,
`reloginRunner`) for historical recovery tasks already in a user's store. `POST /api/accounts/:id/relogin` remains on
the mobile allowlist for older phone clients and returns a clear message pointing to Settings › AI providers.

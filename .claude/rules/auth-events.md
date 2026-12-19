---
paths:
  - "server/authevents.ts"
  - "server/auth/refresh.ts"
  - "server/authevents.test.ts"
  - "server/claudelogin.ts"
  - "server/accounts.ts"
  - "server/runner.ts"
  - "server/providers.ts"
---

**Sign-in log** (`server/authevents.ts`, tested in `server/authevents.test.ts`): every renewal, refusal and sign-out of an AI provider's login is one JSON line in `<data>/auth/YYYY-MM-DD.jsonl` (folder 0700, files 0600) and one `[auth] …` line in the service log. It is the evidence for the login rework: which provider and account signs out, how often, after what, and how many turns ran on that login at the time.

- `recordAuthEvent({provider, account, person, kind, reason?, task?, concurrent?, detail?})`, kinds `renewed`, `renew_failed`, `rejected`, `signed_out`. It never throws.
- Never a secret: `reason` and every string in `detail` pass `redactAuthText` (cuts `sk-ant-…`, JWTs, Google `ya29`/`1//` tokens and `AIza` keys, GitHub/Slack/`sk-` keys, `Bearer …`, `token=`/`api_key:`/`"refresh_token":"…"`-style values, any run of 32+ characters with letters and digits and any of 48+; keeps 300 characters). Put only plain facts in `detail` (times, sizes, flags), never a token, code or key, also not one that "looks safe".
- Where it is written: Claude and Codex renewals through the refresh service (`server/auth/refresh.ts`, `auth-refresh` note: `renewed` / `renew_failed` with `force`, `reason`, `terminal`, `status` and the adapter's facts, Claude's `leftMs` with person null at that layer); Claude refusals in `server/accounts.ts` (`mpTokenRejected`, `accountProblemHit`, the single-user `serverTokenRejected`); Codex, Antigravity and ACP sign-outs in `server/runner.ts` (`noteSignedOut`, with `turnsOnSameLogin` as `concurrent`, and the login file's facts from `loginFileFacts` in `server/providers.ts`: exists, size, modified time, last refresh, Codex `authMode`, expiry, whether a refresh token is there; never its values; skipped for shared (Codex and agy/ACP `sharedLinux`), incognito, computer and SSH-place turns; `noteSignedOut` never throws into `settleTurn`: a failed lookup still writes the row).
- Kept `KEEP_DAYS` (90) days: older day files go on the first write of a day; a read never goes further back and returns at most the newest 5000 rows.
- Read: `GET /api/auth-events?since=&until=` (ISO times, default the last 7 days) returns `{summary, events}` with the caller's own rows; `all=1` from a server admin returns everyone's.

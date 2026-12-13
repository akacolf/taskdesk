---
paths:
  - "server/settings.ts"
  - "server/setaside.ts"
---

`server/settings.ts`: the person's name, whether they saw the tour, keep awake (`~/.taskdesk/settings.json`).

A data file that does not read (cut off, a hand edit, a disk error, the wrong shape) is never saved over: `setAside` in `server/setaside.ts` moves it to `<file>.broken-<time>` and logs it (a parse error by its kind only, never the content), and the module starts empty. Only a missing file is a first start. The one way for every data file (settings, providers, vault, tasks, accounts, places, webhooks, push and web push lists, retro, migrations, site logins, connseal, WhatsApp config, mesh shares; the Mac guard starts ON after one). Tests `server/setaside.test.ts`.

---
paths:
  - "server/testuntil.ts"
  - "server/testuntil.test.ts"
  - "server/testenv.ts"
  - "scripts/test-waits.mjs"
  - "scripts/test-waits.test.mjs"
  - "scripts/test-waits-baseline.json"
  - "**/*.test.ts"
  - "**/*.test.mjs"
  - "**/*.test.cjs"
---

Waiting in tests (#1411): never sleep a fixed time to wait for async work.

- Use the shared `until(what, ok, ms, opts?)` helper from `server/testuntil.ts` (works via ESM `import { until } from './testuntil.ts'` and CJS `require('../server/testuntil.ts')`). It polls `ok()` until truthy and fails with `timed out after <time> waiting for: <what>` (optional `opts.detail` adds diagnostics only on timeout).
- Do not define a local `until()` polling loop in a test file.
- `scripts/test-waits.test.mjs` runs in `pnpm test` and ratchets fixed waits (`await new Promise((r) => setTimeout(...))`, local `sleep`/`wait` wrappers, `timers/promises` `setTimeout`) per test file against `scripts/test-waits-baseline.json`. Counts may only go down; after removing a fixed wait, lock in the lower count with `node scripts/test-waits.mjs --update`.
- An intentional negative wait (e.g. verifying nothing fires within 300 ms) is exempted with `// allow: <reason>` on its line or the line above.

Data folder in tests (#2613): `pnpm test` loads `server/testenv.ts` (`node --import`) before every test file, which sets `TASKDESK_DATA` to a fresh folder under the tmp folder unless the test set its own. Without it `server/store.ts` and the modules like it use the real `~/.taskdesk` of the Dreamshift running on the computer. Run one file by hand the same way: `node --import ./server/testenv.ts --test server/x.test.ts`. A test that needs its own folder still sets `TASKDESK_DATA` before it imports (dynamic `await import()`, as `server/meshshare.test.ts` does).

Whole reports with `--test-force-exit` (#4865): `pnpm test` (`runTestFiles` in `scripts/mode-tests.mjs`, arguments from `testRunArgs`) ends each test file's process as soon as its tests are done. On Linux and macOS the report goes to the runner through a pipe Node writes asynchronously, so its end could be lost (nodejs/node#64833): a failing test unnamed, counts changing between runs. `server/testenv.ts` makes stdout writes blocking in each test file's own process (only where `node --test` sets `NODE_TEST_CONTEXT`, inside `try`, so the runner and a direct import are untouched); keep it while the flag is used. `scripts/mode-tests.test.mjs` runs `testRunArgs` on a file of 300 tests five times and expects all 300 and the failing one named every time.

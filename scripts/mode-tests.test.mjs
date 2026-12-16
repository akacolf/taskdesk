import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modeTests, testGlobs } from './mode-tests.mjs'

const files = {
  '/r/server/mode.ts': 'export const MODE = 1',
  '/r/server/a.ts': "import { MODE } from './mode.ts'",
  '/r/server/b.ts': "import './a.ts'",
  '/r/server/pure.ts': 'export const x = 1',
  '/r/server/cycle1.ts': "import './cycle2.ts'",
  '/r/server/cycle2.ts': "import './cycle1.ts'; import './pure.ts'",
  '/r/server/direct.test.ts': "import './a.ts'",
  '/r/server/deep.test.ts': "import './b.ts'",
  '/r/server/pure.test.ts': "import './pure.ts'",
  '/r/server/cycle.test.ts': "import './cycle1.ts'",
  '/r/server/env.test.ts': "process.env.TASKDESK_MODE = 'server'",
  '/r/server/spawn.test.ts': "import { spawn } from 'node:child_process'",
}
const opts = { read: (f) => files[f], exists: (f) => f in files, modeFile: '/r/server/mode.ts' }

test('a test depends on the mode when its imports reach mode.ts, it names the mode, or it starts a process', () => {
  const tests = Object.keys(files).filter((f) => f.endsWith('.test.ts'))
  assert.deepEqual(modeTests(tests, opts).sort(), ['/r/server/deep.test.ts', '/r/server/direct.test.ts', '/r/server/env.test.ts', '/r/server/spawn.test.ts'])
})

test('the test globs are the ones of `pnpm test`', () => {
  const globs = testGlobs({ scripts: { test: 'X=1 node --test --test-force-exit server/*.test.ts web/ui/*.test.ts site-reports/*.test.mjs' } })
  assert.deepEqual(globs, ['server/*.test.ts', 'web/ui/*.test.ts', 'site-reports/*.test.mjs'])
  assert.ok(testGlobs().length > 5)
})

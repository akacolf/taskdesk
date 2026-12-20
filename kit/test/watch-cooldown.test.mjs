// checkUsage only marks an early warning window as warned when the dialog was actually shown.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'watch-cooldown-')))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const KIT = path.join(root, '.config', 'taskdesk')
fs.mkdirSync(KIT, { recursive: true })
Object.assign(process.env, { HOME: root, TASKDESK_KIT_HOME: KIT, TASKDESK_KIT_SECRETS: 'file' })

const now = Date.now()
const reset = Math.round(now / 1000) + 3600
fs.writeFileSync(
  path.join(KIT, 'usage.json'),
  JSON.stringify({
    threshold: 98,
    sessions: {
      cli: {
        entrypoint: 'cli',
        source: 'cli',
        fiveHour: { used: 99, resetsAt: reset },
        sevenDay: { used: 99, resetsAt: reset + 86400 },
        at: new Date(now).toISOString(),
      },
    },
  }),
)

const watch = await import('../lib/watch.mjs')

test('checkUsage retries a window that hit cooldown instead of silencing it', async () => {
  const seen1 = []
  await watch._checkUsage(now, async (_where, msg) => {
    seen1.push(msg)
    return seen1.length === 1 ? 'shown' : 'cooldown'
  })
  assert.equal(seen1.length, 2, 'both windows attempted on the first round')

  // On the next round after cooldown ends, only the second window should be retried.
  const seen2 = []
  await watch._checkUsage(now, async (_where, msg) => {
    seen2.push(msg)
    return 'shown'
  })
  assert.deepEqual(seen2, [seen1[1]], 'the window that hit cooldown is retried; the shown one is not')

  // Once both have been shown, neither is retried.
  const seen3 = []
  await watch._checkUsage(now, async (_where, msg) => {
    seen3.push(msg)
    return 'shown'
  })
  assert.deepEqual(seen3, [])
})

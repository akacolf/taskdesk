// `taskdesk status move <section> <number|words> <to-section>`: the to-section is the last word, the words between
// the two sections name the item - so multi-word titles work like `done` (#2230).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const STATUS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'status.mjs')

// statusCommand resolves STATUS.json under TASKDESK_KIT_HOME (read at module load), so run it in a subprocess.
function home(status) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckmove-')))
  const kitHome = path.join(root, 'kit')
  const dir = path.join(root, 'coord')
  fs.mkdirSync(kitHome, { recursive: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(kitHome, 'config.json'), JSON.stringify({ coordinatorDir: dir }))
  fs.writeFileSync(path.join(dir, 'STATUS.json'), JSON.stringify(status))
  return root
}

function run(root, ...args) {
  const code = `import { statusCommand } from ${JSON.stringify('file://' + STATUS.replace(/\\/g, '/'))}; statusCommand(${JSON.stringify(args)}, {})`
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    env: { ...process.env, TASKDESK_KIT_HOME: path.join(root, 'kit') },
  })
}

const saved = (root) => JSON.parse(fs.readFileSync(path.join(root, 'coord', 'STATUS.json'), 'utf8'))
const titles = (list) => (list || []).map((it) => (typeof it === 'string' ? it : it.title))

test('move: a multi-word title names the item (#2230)', () => {
  const root = home({ waitingForYou: ['fix the login bug', 'other item'] })
  try {
    const r = run(root, 'move', 'waiting', 'fix', 'the', 'login', 'bug', 'next')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /fix the login bug: Waiting for you → Next up/)
    const s = saved(root)
    assert.deepEqual(titles(s.waitingForYou), ['other item'])
    assert.deepEqual(titles(s.nextUp), ['fix the login bug'])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

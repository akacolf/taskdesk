#!/usr/bin/env node
// The tests a change can affect (CI runs these on a pull request; the merge queue and master run every test).
// A test is affected when a changed file is one of its own imports (followed through every file it imports) or
// is named in it or in a file it imports by its path (a cases file, a script it starts, a doc it reads). Files that
// every test depends on (package.json, the lockfile, the test setup, this script, the CI file) select every test.
// A new test or module needs no list: the graph is read from the code.
//   affected-tests.mjs <base>          print the affected test files, or ALL
//   affected-tests.mjs --run <base>    run them like `pnpm test` (ALL runs `pnpm test` itself)
import { readFileSync, existsSync, statSync, globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importsOf, testGlobs } from './mode-tests.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const GLOBAL = /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.nvmrc|tsconfig[^/]*\.json|server\/testenv\.ts|scripts\/(affected|mode)-tests\.mjs|\.github\/workflows\/ci\.yml)$/
const TOKEN = /[\w@.\/-]+\.(?:ts|tsx|mjs|cjs|js|json|sh|md|ps1|swift|kt)\b/g

/** Files a file refers to: its imports and the paths it writes out that exist. A test names any file (a script it
 * starts, a doc it reads); a source file only the data files it reads (a comment naming a doc must not link them). */
export function refsOf(file, { read, exists, root }) {
  const out = new Set(importsOf(file, read, exists))
  const isTest = /\.test\.[a-z]+$/.test(file)
  for (const t of read(file).match(TOKEN) || []) {
    if (!isTest && !/\.(json|sh|ps1)$/.test(t)) continue
    for (const base of [dirname(file), root]) {
      const f = resolve(base, t.replace(/^\.?\//, ''))
      if (f !== file && f.startsWith(root + '/') && exists(f)) out.add(f)
    }
  }
  return out
}

/** @returns {'ALL' | string[]} the tests (absolute paths) a change of `changed` (repo-relative) can affect. */
export function affected(tests, changed, { read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile(), root = ROOT } = {}) {
  if (changed.some((c) => GLOBAL.test(c))) return 'ALL'
  // The reference graph once (a file's references are read once), then walked backwards from the changed files.
  const back = new Map() // file -> the files that refer to it
  const seen = new Set(tests)
  const queue = [...tests]
  while (queue.length) {
    const f = queue.pop()
    let refs = []
    try { refs = [...refsOf(f, { read, exists, root })] } catch { /* unreadable: no edge */ }
    for (const r of refs) {
      if (!back.has(r)) back.set(r, [])
      back.get(r).push(f)
      if (!seen.has(r)) { seen.add(r); queue.push(r) }
    }
  }
  const reached = new Set()
  const walk = changed.map((c) => join(root, c))
  while (walk.length) {
    const f = walk.pop()
    if (reached.has(f)) continue
    reached.add(f)
    walk.push(...(back.get(f) || []))
  }
  return tests.filter((t) => reached.has(t))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const run = args[0] === '--run'
  const base = args[run ? 1 : 0]
  const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
  // A base commit that cannot be read (not fetched) must never skip tests: the whole suite runs.
  const changed = diff.status === 0 ? diff.stdout.split('\n').filter(Boolean) : ['package.json']
  if (diff.status !== 0) console.error(`git diff against ${base} failed (${diff.stderr.trim()}): running every test`)
  const all = testGlobs().flatMap((g) => globSync(g, { cwd: ROOT })).map((f) => join(ROOT, f)).sort()
  const sel = affected(all, changed)
  const files = sel === 'ALL' ? 'ALL' : sel.map((f) => relative(ROOT, f))
  if (!run) { console.log(files === 'ALL' ? 'ALL' : files.join('\n')); process.exit(0) }
  if (files === 'ALL') {
    console.error(`${changed.length} changed files include one every test depends on: running all ${all.length} test files`)
    process.exit(spawnSync('pnpm', ['test'], { cwd: ROOT, stdio: 'inherit' }).status ?? 1)
  }
  console.error(`${files.length} of ${all.length} test files can be affected by ${changed.length} changed files`)
  if (!files.length) process.exit(0)
  const r = spawnSync(process.execPath, ['--import', './server/testenv.ts', '--test', '--test-concurrency=4', '--test-timeout=120000', '--test-force-exit', ...files], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, TASKDESK_KIT_SECRETS: 'file' },
  })
  process.exit(r.status ?? 1)
}

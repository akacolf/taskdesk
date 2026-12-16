#!/usr/bin/env node
// The tests whose result can depend on TASKDESK_MODE (CI's "Server mode (Linux)" job runs only these; the core job
// runs every test in the default mode). A test depends on the mode when it reaches server/mode.ts through its imports,
// names TASKDESK_MODE or mode.ts itself, or starts another process (child_process): that process reads the mode too.
// The rule follows the imports, so a new test or module needs no list. `mode-tests.mjs` prints the files,
// `mode-tests.mjs --run` runs them like `pnpm test`.
import { readFileSync, existsSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { globSync } from 'node:fs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// The same test files as `pnpm test`: its globs, read from package.json, so a new test folder needs no second edit.
export const testGlobs = (pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))) =>
  pkg.scripts.test.split(/\s+/).filter((t) => /\.test\.[a-z]+$/.test(t))
const MODE_FILE = join(ROOT, 'server/mode.ts')
const EXT = ['', '.ts', '.tsx', '.mjs', '.cjs', '.js']

/** Local files a source file imports or requires (relative specifiers only). */
export function importsOf(file, read = (f) => readFileSync(f, 'utf8'), exists = (f) => existsSync(f) && statSync(f).isFile()) {
  const out = new Set()
  for (const m of read(file).matchAll(/(?:from|import|require)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), m[1])
    const hit = EXT.map((e) => base + e).find(exists)
    if (hit) out.add(hit)
  }
  return out
}

export function modeTests(tests, { read = (f) => readFileSync(f, 'utf8'), exists, modeFile = MODE_FILE } = {}) {
  const memo = new Map()
  const reaches = (file, seen = new Set()) => {
    if (file === modeFile) return true
    if (memo.has(file)) return memo.get(file)
    if (seen.has(file)) return false
    seen.add(file)
    const hit = [...importsOf(file, read, exists)].some((f) => reaches(f, seen))
    if (seen.size === 1 || hit) memo.set(file, hit) // only a complete answer is cached (a cycle cut can hide a hit)
    return hit
  }
  return tests.filter((t) => reaches(t) || /TASKDESK_MODE|mode\.ts|child_process/.test(read(t)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = testGlobs().flatMap((g) => globSync(g, { cwd: ROOT })).map((f) => join(ROOT, f)).sort()
  const files = modeTests(all).map((f) => f.slice(ROOT.length + 1))
  if (!process.argv.includes('--run')) {
    console.log(files.join('\n'))
    process.exit(0)
  }
  console.error(`${files.length} of ${all.length} test files depend on the mode`)
  const r = spawnSync(process.execPath, ['--import', './server/testenv.ts', '--test', '--test-concurrency=4', '--test-timeout=120000', '--test-force-exit', ...files], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, TASKDESK_KIT_SECRETS: 'file' },
  })
  process.exit(r.status ?? 1)
}

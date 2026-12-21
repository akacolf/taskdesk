// The file side of `taskdesk memory sync` (lib/memsync.mjs): list, read and write one memory folder.
// Only node: built-ins, because the same source also runs on the server: memsync sends this file's text to
// `node --input-type=module -e` over ssh, so the server needs no particular kit version for it.
// Never deletes a memory file. A file it replaces is copied to the backup folder first, and it writes only when the
// file is still the one the plan saw (sha1), so a file an agent changed in the meantime is left alone.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Memory files: one folder, *.md, no dot files (the temp files below start with a dot). */
export const MEMORY_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]*\.md$/
/** Backup folders (one per run that replaced something) kept per side. */
export const KEEP_BACKUPS = 30

export const expandHome = d => d.replace(/^~(?=\/|$)/, os.homedir())
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex')

/** The tombstones of a folder (lib/memstore.mjs): { name.md: ms it was forgotten }. */
export function readTombstones(dir) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(expandHome(dir), '.tombstones.json'), 'utf8'))
    return t && typeof t === 'object' ? t : {}
  } catch {
    return {}
  }
}

/** { exists, files: { name: { mtimeMs, sha } }, tombstones } */
export function listMemory(dir) {
  dir = expandHome(dir)
  let names
  try {
    names = fs.readdirSync(dir)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return { exists: false, files: {}, tombstones: {} }
  }
  const files = {}
  for (const name of names) {
    if (!MEMORY_NAME.test(name)) continue
    const p = path.join(dir, name)
    try {
      const st = fs.lstatSync(p)
      if (st.isFile()) files[name] = { mtimeMs: Math.floor(st.mtimeMs), sha: sha1(fs.readFileSync(p)) }
    } catch (e) {
      // A note can be forgotten after readdir or after lstat. The rest of the folder still syncs.
      if (e.code !== 'ENOENT') throw e
    }
  }
  return { exists: true, files, tombstones: readTombstones(dir) }
}

/** { name: { content (base64), mtimeMs, sha } } for the names that exist. */
export function readMemory(dir, names) {
  dir = expandHome(dir)
  const out = {}
  for (const name of names) {
    if (!MEMORY_NAME.test(name)) throw new Error(`Not a memory file name: ${name}`)
    const p = path.join(dir, name)
    let buf, st
    try {
      st = fs.lstatSync(p)
      if (!st.isFile()) continue
      buf = fs.readFileSync(p)
    } catch (e) {
      if (e.code === 'ENOENT') continue
      throw e
    }
    out[name] = { content: buf.toString('base64'), mtimeMs: Math.floor(st.mtimeMs), sha: sha1(buf) }
  }
  return out
}

/**
 * files: [{ name, content (base64), mtimeMs, expect: sha1 the file has now, or null when it must not exist }].
 * Returns { name: 'ok' | 'same' | 'changed' }: 'changed' = the file is no longer what the plan saw; not written.
 */
export function writeMemory(dir, { files, backup }) {
  dir = expandHome(dir)
  fs.mkdirSync(dir, { recursive: true })
  const results = {}
  let backupDir = null
  for (const f of files) {
    if (!MEMORY_NAME.test(f.name)) throw new Error(`Not a memory file name: ${f.name}`)
    const p = path.join(dir, f.name)
    const buf = Buffer.from(f.content, 'base64')
    let current = null
    try {
      current = sha1(fs.readFileSync(p))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    if (current === sha1(buf)) {
      results[f.name] = 'same'
      continue
    }
    if (current !== f.expect) {
      results[f.name] = 'changed'
      continue
    }
    if (current !== null) {
      if (!backupDir) {
        backupDir = expandHome(backup)
        fs.mkdirSync(backupDir, { recursive: true })
      }
      fs.copyFileSync(p, path.join(backupDir, f.name))
    }
    const tmp = path.join(dir, `.${f.name}.memsync.tmp`)
    fs.writeFileSync(tmp, buf, { mode: 0o644 })
    const t = new Date(f.mtimeMs)
    fs.utimesSync(tmp, t, t)
    fs.renameSync(tmp, p)
    results[f.name] = 'ok'
  }
  if (backupDir) pruneBackups(path.dirname(backupDir))
  return results
}

/**
 * A note forgotten on the other side (its tombstone is newer than this copy): moved to .trash here too, with a tombstone,
 * as lib/memstore.mjs's forget does. Only when it is still the file the plan saw (sha1). Returns { name: 'ok'|'changed'|'gone' }.
 */
export function removeMemory(dir, { names, at }) {
  dir = expandHome(dir)
  const results = {}
  const stones = readTombstones(dir)
  for (const { name, expect } of names) {
    if (!MEMORY_NAME.test(name) || name === 'MEMORY.md') throw new Error(`Not a memory file name: ${name}`)
    const p = path.join(dir, name)
    let current = null
    try {
      current = sha1(fs.readFileSync(p))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    if (current === null) {
      results[name] = 'gone'
      continue
    }
    if (current !== expect) {
      results[name] = 'changed'
      continue
    }
    const trash = path.join(dir, '.trash')
    fs.mkdirSync(trash, { recursive: true })
    fs.renameSync(p, path.join(trash, `${at}-${name}`))
    stones[name] = at
    results[name] = 'ok'
  }
  if (Object.values(results).includes('ok')) {
    const tmp = path.join(dir, '.tombstones.json.memsync.tmp')
    fs.writeFileSync(tmp, JSON.stringify(stones, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, path.join(dir, '.tombstones.json'))
  }
  return results
}

function pruneBackups(parent) {
  const runs = fs.readdirSync(parent).filter(n => /^\d{8}-\d{6}/.test(n)).sort()
  for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_BACKUPS))) fs.rmSync(path.join(parent, old), { recursive: true, force: true })
}

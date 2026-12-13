// The coordinator status page (lib/dashboard.mjs): error handling for malformed request URLs,
// unreadable handoff/static files, and bind failures (EADDRINUSE).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckdash-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')

const { statusFile } = await import('../lib/coordinator.mjs')
const { serve } = await import('../lib/dashboard.mjs')

after(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const close = server => new Promise(resolve => server.close(() => resolve()))

function rawRequest(port, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => socket.write(payload))
    let data = ''
    socket.setEncoding('utf8')
    socket.on('data', chunk => (data += chunk))
    socket.on('end', () => resolve(data))
    socket.on('error', reject)
  })
}

function writeStatus(data) {
  const file = statusFile()
  fs.rmSync(file, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data))
}

test('serve: malformed req.url returns 400 and keeps the server alive', async t => {
  const server = await serve({ port: 0, log: () => {} })
  t.after(() => close(server))
  const { port } = server.address()

  const raw = await rawRequest(port, `GET http://[invalid HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`)
  assert.match(raw, /^HTTP\/1\.1 400 /)
  assert.match(raw, /bad request\n/)

  const health = await fetch(`http://127.0.0.1:${port}/healthz`)
  assert.equal(health.status, 200)
  assert.equal(await health.text(), '{"ok":true}')
})

test('serve: /handoff returns 200 for a readable file, 404 when absent, and 500 on EISDIR or EACCES', async t => {
  const server = await serve({ port: 0, log: () => {} })
  t.after(() => close(server))
  const base = `http://127.0.0.1:${server.address().port}`

  // Absent handoff -> 404
  writeStatus({})
  let res = await fetch(`${base}/handoff`)
  assert.equal(res.status, 404)
  assert.equal(await res.text(), 'No handoff file\n')

  // Readable handoff file -> 200
  const okFile = path.join(root, 'HANDOFF-ok.md')
  fs.writeFileSync(okFile, '# Handoff notes\n')
  writeStatus({ handoff: okFile })
  res = await fetch(`${base}/handoff`)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '# Handoff notes\n')

  // Directory named HANDOFF.md (EISDIR) -> 500
  const dirHandoff = path.join(root, 'HANDOFF-dir.md')
  fs.mkdirSync(dirHandoff, { recursive: true })
  writeStatus({ handoff: dirHandoff })
  res = await fetch(`${base}/handoff`)
  assert.equal(res.status, 500)
  assert.match(await res.text(), /^handoff: /)

  // Unreadable handoff file (EACCES) -> 500 (skip if root ignores mode 000)
  if (process.getuid?.() !== 0) {
    const locked = path.join(root, 'HANDOFF-locked.md')
    fs.writeFileSync(locked, 'secret\n')
    fs.chmodSync(locked, 0o000)
    t.after(() => fs.chmodSync(locked, 0o600))
    writeStatus({ handoff: locked })
    res = await fetch(`${base}/handoff`)
    assert.equal(res.status, 500)
    assert.match(await res.text(), /^handoff: /)
  }

  // Unreadable STATUS.json (EISDIR) -> 500
  const sf = statusFile()
  fs.rmSync(sf, { recursive: true, force: true })
  fs.mkdirSync(sf, { recursive: true })
  res = await fetch(`${base}/handoff`)
  assert.equal(res.status, 500)
  assert.match(await res.text(), /^handoff: /)

  // Server is still healthy after all errors
  const health = await fetch(`${base}/healthz`)
  assert.equal(health.status, 200)
})

test('serve: missing or unreadable index.html returns 500 without crashing', async t => {
  const missingIndex = path.join(root, 'missing-index.html')
  const server = await serve({ port: 0, index: missingIndex, log: () => {} })
  t.after(() => close(server))
  const base = `http://127.0.0.1:${server.address().port}`

  const res = await fetch(`${base}/`)
  assert.equal(res.status, 500)
  assert.match(await res.text(), /^index\.html: /)

  const health = await fetch(`${base}/healthz`)
  assert.equal(health.status, 200)
})

test('serve: rejects cleanly with EADDRINUSE when the port is already taken', async t => {
  const blocker = await serve({ port: 0, log: () => {} })
  t.after(() => close(blocker))
  const { port } = blocker.address()

  await assert.rejects(() => serve({ port, log: () => {} }), { code: 'EADDRINUSE' })
})

test('serve: enforces loopback host, GET method, and 404 for unknown routes', async t => {
  const server = await serve({ port: 0, log: () => {} })
  t.after(() => close(server))
  const { port } = server.address()

  const badHost = await rawRequest(port, `GET /healthz HTTP/1.1\r\nHost: evil.example:${port}\r\nConnection: close\r\n\r\n`)
  assert.match(badHost, /^HTTP\/1\.1 403 /)

  const badMethod = await fetch(`http://127.0.0.1:${port}/healthz`, { method: 'POST' })
  assert.equal(badMethod.status, 405)

  const notFound = await fetch(`http://127.0.0.1:${port}/unknown`)
  assert.equal(notFound.status, 404)
})

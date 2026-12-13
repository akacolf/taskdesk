import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { formatEventLines, formatTaskList, parseTaskArgs, serviceUrl, tasksCommand } from '../lib/tasks.mjs'

function startMockServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        const body = raw ? JSON.parse(raw) : null
        const out = handler({ method: req.method, url: req.url, headers: req.headers, body })
        res.writeHead(out.status ?? 200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(out.body ?? {}))
      })
    })
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => srv.close(r)) })
    })
  })
}

test('serviceUrl prefers explicit override, then TASKDESK_URL, then TASKDESK_PORT', () => {
  assert.equal(serviceUrl('http://127.0.0.1:9999/', {}), 'http://127.0.0.1:9999')
  assert.equal(serviceUrl(undefined, { TASKDESK_URL: 'https://td.example.com///' }), 'https://td.example.com')
  assert.equal(serviceUrl(undefined, { TASKDESK_PORT: '5271' }), 'http://127.0.0.1:5271')
  assert.equal(serviceUrl(undefined, {}), 'http://127.0.0.1:5270')
})

test('parseTaskArgs parses flags and positionals cleanly', () => {
  const { opts, pos } = parseTaskArgs(['new', 'Fix', 'flaky', 'test', '--dir', './app', '--model', 'sonnet', '--json'])
  assert.deepEqual(pos, ['new', 'Fix', 'flaky', 'test'])
  assert.equal(opts.dir, './app')
  assert.equal(opts.model, 'sonnet')
  assert.equal(opts.json, true)
  assert.throws(() => parseTaskArgs(['--nope']), /Unknown option/)
  assert.throws(() => parseTaskArgs(['--dir']), /Missing value/)
})

test('formatTaskList and formatEventLines produce clean readable output', () => {
  assert.equal(formatTaskList([]), 'No tasks.')
  const list = formatTaskList([
    { id: 't1', title: 'Ship v2', cwd: '/tmp/my-app', status: 'working', busy: true },
    { id: 't2', title: 'Review PR', cwd: '/tmp/web', status: 'input', pending: 'ask' },
  ])
  assert.match(list, /^\* t1\s+working\s+my-app\s+Ship v2/m)
  assert.match(list, /^! t2\s+ask\s+web\s+Review PR/m)

  const lines = formatEventLines([
    { kind: 'user', text: 'Run tests' },
    { kind: 'tool', name: 'Bash', summary: 'pnpm test' },
    { kind: 'assistant', text: 'hidden', hidden: 'rewound' },
    { kind: 'done', summary: 'All green' },
  ])
  assert.deepEqual(lines, ['[you] Run tests', '[done] All green'])
})

test('tasksCommand list, new, show, reply, stop, and wait work end-to-end over HTTP', async () => {
  const calls = []
  let polls = 0
  const srv = await startMockServer((req) => {
    calls.push({ method: req.method, url: req.url, header: req.headers['x-taskdesk'], body: req.body })
    if (req.method === 'GET' && req.url === '/api/tasks?archived=none') {
      return { body: [{ id: 't1', title: 'Build feature', cwd: '/tmp/repo', status: 'input', pending: 'done' }] }
    }
    if (req.method === 'POST' && req.url === '/api/tasks') {
      return { body: { id: 't2', title: 'New task', cwd: req.body.cwd, status: 'working', busy: true } }
    }
    if (req.method === 'GET' && req.url === '/api/tasks/t2') {
      polls++
      return { body: { id: 't2', title: 'New task', cwd: '/tmp/repo', status: polls < 2 ? 'working' : 'input', busy: polls < 2, pending: polls < 2 ? null : 'done' } }
    }
    if (req.method === 'GET' && req.url === '/api/tasks/t2/events?tail=10') {
      return { body: [{ kind: 'done', summary: 'Finished cleanly' }] }
    }
    if (req.method === 'POST' && req.url === '/api/tasks/t2/reply') {
      return { body: { ok: true } }
    }
    if (req.method === 'POST' && req.url === '/api/tasks/t2/stop') {
      return { body: { ok: true } }
    }
    return { status: 404, body: { error: 'Not found' } }
  })

  try {
    const out = []
    const io = { log: (s) => out.push(s), err: (s) => out.push(`ERR:${s}`), env: { TASKDESK_URL: srv.url }, cwd: '/tmp/repo', sleep: async () => {} }

    assert.equal(await tasksCommand(['list'], io), 0)
    assert.match(out.pop(), /Build feature/)

    assert.equal(await tasksCommand(['new', 'Add', 'tests', '--model', 'sonnet'], io), 0)
    assert.match(out.pop(), /Started t2/)

    assert.equal(await tasksCommand(['reply', 't2', 'Also', 'check', 'lint', '--wait'], io), 0)
    assert.equal(out.pop(), 'Queued reply on t2.')

    assert.equal(await tasksCommand(['stop', 't2'], io), 0)
    assert.equal(out.pop(), 'Stopped t2.')

    assert.equal(await tasksCommand(['wait', 't2', '--interval', '10'], io), 0)
    assert.match(out.pop(), /t2 \(done\): \[done\] Finished cleanly/)

    assert.equal(await tasksCommand(['show', 't2', '--events'], io), 0)
    assert.match(out.join('\n'), /Finished cleanly/)

    assert.ok(calls.every((c) => c.header === '1'))
  } finally {
    await srv.close()
  }
})

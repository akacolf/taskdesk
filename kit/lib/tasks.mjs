// `taskdesk tasks`: list, start, inspect, reply to, stop, and wait on Taskdesk tasks from the terminal.
// Talks to the Taskdesk service over HTTP (TASKDESK_URL, or http://127.0.0.1:${TASKDESK_PORT || 5270}).
// Zero external dependencies; tested in kit/test/tasks.test.mjs.
import path from 'node:path'

const DEFAULT_PORT = 5270

/** Base URL of the Taskdesk service (strips trailing slashes). */
export function serviceUrl(override, env = process.env) {
  const raw = override || env.TASKDESK_URL || `http://127.0.0.1:${env.TASKDESK_PORT || DEFAULT_PORT}`
  return raw.replace(/\/+$/, '')
}

/** Perform one JSON request against the Taskdesk service. */
export async function apiRequest(method, apiPath, { body, url, token, env = process.env, fetchImpl = fetch } = {}) {
  const base = serviceUrl(url, env)
  const headers = { 'x-taskdesk': '1', accept: 'application/json' }
  const auth = token ?? env.TASKDESK_TOKEN
  if (auth) headers.authorization = `Bearer ${auth}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  let res
  try {
    res = await fetchImpl(`${base}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Could not reach Taskdesk at ${base} (${msg}). Is the service running?`)
  }
  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { raw: text }
    }
  }
  if (!res.ok) {
    const errMsg = data && typeof data === 'object' && 'error' in data && data.error ? String(data.error) : `HTTP ${res.status}`
    const e = new Error(errMsg)
    e.status = res.status
    throw e
  }
  return data
}

/** Compact one-character status glyph for terminal tables. */
export function statusGlyph(task) {
  if (task.busy || task.status === 'working') return '*'
  if (task.pending === 'ask' || task.pending === 'error' || task.pending === 'limit') return '!'
  if (task.status === 'archived') return '-'
  return ' '
}

/** Format a task list as an aligned plain-text table. */
export function formatTaskList(tasks) {
  if (!tasks.length) return 'No tasks.'
  return tasks
    .map((t) => {
      const folder = t.cwd ? path.basename(t.cwd.replace(/[\\/]+$/, '')) || t.cwd : ''
      const state = t.busy ? 'working' : (t.pending || t.status || 'idle')
      return `${statusGlyph(t)} ${String(t.id).padEnd(10)} ${state.padEnd(9)} ${folder.padEnd(18).slice(0, 18)}  ${t.title || '(untitled)'}`
    })
    .join('\n')
}

/** Extract readable lines from chat events for `show` / `wait`. */
export function formatEventLines(events) {
  const lines = []
  for (const ev of events) {
    if (ev.hidden) continue
    if (ev.kind === 'user' && ev.text) lines.push(`[you] ${ev.text.trim()}`)
    else if (ev.kind === 'assistant' && ev.text) lines.push(`[agent] ${ev.text.trim()}`)
    else if (ev.kind === 'ask' && ev.question) lines.push(`[question] ${ev.question.trim()}`)
    else if (ev.kind === 'done' && ev.summary) lines.push(`[done] ${ev.summary.trim()}`)
    else if (ev.kind === 'error' && ev.text) lines.push(`[error] ${ev.text.trim()}`)
  }
  return lines
}

/** Parse CLI flags/positionals for `taskdesk tasks …`. */
export function parseTaskArgs(argv) {
  const opts = { all: false, json: false, wait: false, events: false }
  const pos = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--all') opts.all = true
    else if (a === '--json') opts.json = true
    else if (a === '--wait') opts.wait = true
    else if (a === '--events') opts.events = true
    else if (a === '--dir' || a === '--model' || a === '--url' || a === '--tail' || a === '--timeout' || a === '--interval') {
      const v = argv[++i]
      if (v === undefined) throw new Error(`Missing value for ${a}`)
      opts[a.slice(2)] = v
    } else if (a.startsWith('--')) {
      throw new Error(`Unknown option: ${a}`)
    } else {
      pos.push(a)
    }
  }
  return { opts, pos }
}

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms))

/** Entry point for `taskdesk tasks [subcommand …]`. Returns exit code (0 on success). */
export async function tasksCommand(argv, io = {}) {
  const log = io.log ?? ((s) => console.log(s))
  const errLog = io.err ?? ((s) => console.error(s))
  const env = io.env ?? process.env
  const cwd = io.cwd ?? process.cwd()
  const fetchImpl = io.fetchImpl ?? fetch
  const sleep = io.sleep ?? SLEEP

  const { opts, pos } = parseTaskArgs(argv)
  const sub = pos[0] || 'list'
  const req = (method, apiPath, body) => apiRequest(method, apiPath, { body, url: opts.url, env, fetchImpl })

  if (sub === 'list' || sub === 'ls') {
    const query = opts.all ? '' : '?archived=none'
    const tasks = await req('GET', `/api/tasks${query}`)
    log(opts.json ? JSON.stringify(tasks, null, 2) : formatTaskList(tasks))
    return 0
  }

  if (sub === 'new' || sub === 'start') {
    const prompt = pos.slice(1).join(' ').trim()
    if (!prompt) throw new Error('Usage: taskdesk tasks new <prompt> [--dir <path>] [--model <model>] [--json]')
    const dir = opts.dir ? path.resolve(cwd, opts.dir) : cwd
    const payload = { prompt, cwd: dir }
    if (opts.model) payload.model = opts.model
    const task = await req('POST', '/api/tasks', payload)
    if (opts.json) log(JSON.stringify(task, null, 2))
    else log(`Started ${task.id}: ${task.title || prompt}`)
    return 0
  }

  if (sub === 'show' || sub === 'get') {
    const id = pos[1]
    if (!id) throw new Error('Usage: taskdesk tasks show <id> [--events] [--tail <n>] [--json]')
    const task = await req('GET', `/api/tasks/${encodeURIComponent(id)}`)
    const tail = opts.tail ? Math.max(1, Number(opts.tail) || 10) : 10
    const events = opts.events || opts.tail ? await req('GET', `/api/tasks/${encodeURIComponent(id)}/events?tail=${tail}`) : null
    if (opts.json) {
      log(JSON.stringify(events ? { task, events } : task, null, 2))
      return 0
    }
    const state = task.busy ? 'working' : (task.pending || task.status || 'idle')
    const head = [
      `${task.id}  ${task.title || '(untitled)'}`,
      `Status: ${state}`,
      task.cwd ? `Folder: ${task.cwd}` : null,
      task.model ? `Model:  ${task.model}` : null,
      task.brief ? `Brief:  ${task.brief}` : null,
    ].filter(Boolean)
    log(head.join('\n'))
    if (events) {
      const lines = formatEventLines(events)
      if (lines.length) log(`\n${lines.join('\n')}`)
    }
    return 0
  }

  if (sub === 'reply' || sub === 'send') {
    const id = pos[1]
    const text = pos.slice(2).join(' ').trim()
    if (!id || !text) throw new Error('Usage: taskdesk tasks reply <id> <message> [--wait] [--json]')
    const res = await req('POST', `/api/tasks/${encodeURIComponent(id)}/reply`, {
      text,
      mode: opts.wait ? 'wait' : 'continue',
    })
    if (opts.json) log(JSON.stringify(res, null, 2))
    else log(opts.wait ? `Queued reply on ${id}.` : `Sent reply to ${id}.`)
    return 0
  }

  if (sub === 'stop') {
    const id = pos[1]
    if (!id) throw new Error('Usage: taskdesk tasks stop <id> [--json]')
    const res = await req('POST', `/api/tasks/${encodeURIComponent(id)}/stop`)
    if (opts.json) log(JSON.stringify(res, null, 2))
    else log(`Stopped ${id}.`)
    return 0
  }

  if (sub === 'wait') {
    const id = pos[1]
    if (!id) throw new Error('Usage: taskdesk tasks wait <id> [--timeout <sec>] [--json]')
    const timeoutMs = opts.timeout ? Math.max(1, Number(opts.timeout)) * 1000 : 0
    const intervalMs = opts.interval ? Math.max(10, Number(opts.interval)) : 1500
    const deadline = timeoutMs ? Date.now() + timeoutMs : 0
    for (;;) {
      const task = await req('GET', `/api/tasks/${encodeURIComponent(id)}`)
      if (!task.busy && task.status !== 'working') {
        const events = await req('GET', `/api/tasks/${encodeURIComponent(id)}/events?tail=10`).catch(() => [])
        const lines = formatEventLines(events)
        const last = lines[lines.length - 1] ?? ''
        if (opts.json) log(JSON.stringify({ task, last }, null, 2))
        else log(`${task.id} (${task.pending || task.status || 'idle'})${last ? `: ${last}` : ''}`)
        return task.pending === 'error' ? 2 : 0
      }
      if (deadline && Date.now() >= deadline) {
        errLog(`Timed out waiting for ${id}.`)
        return 3
      }
      await sleep(intervalMs)
    }
  }

  throw new Error(`Unknown tasks subcommand "${sub}". Use: list, new, show, reply, stop, wait.`)
}

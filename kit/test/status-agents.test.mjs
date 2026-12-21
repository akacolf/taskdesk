import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { agentState } from '../lib/status.mjs'

test('agents recognize a final report larger than the first transcript read', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamshift-agents-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'agent-example.jsonl')
  const report = 'é'.repeat(140_000)
  const entry = { type: 'assistant', message: { stop_reason: 'end_turn', content: report } }
  fs.writeFileSync(file, JSON.stringify(entry) + '\n')
  const state = agentState(file, 15)
  assert.equal(state.state, 'done')
  assert.equal(state.last, report)
})

test('agents find an interruption before a large trailing transcript entry', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamshift-agents-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'agent-example.jsonl')
  const entries = [
    { type: 'user', message: { content: '[Request interrupted by user]' } },
    { type: 'progress', detail: 'x'.repeat(300_000) },
  ]
  fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n'))
  assert.equal(agentState(file, 15).state, 'stopped')
})

test('agents only treat the interruption marker as a stopped agent', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamshift-agents-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'agent-example.jsonl')
  for (const [text, expected] of [
    ['Investigate the error message Request interrupted by user.', 'running'],
    ['[Request interrupted by user for tool use]', 'stopped'],
  ]) {
    const entry = { type: 'user', message: { content: [{ type: 'text', text }] } }
    fs.writeFileSync(file, JSON.stringify(entry) + '\n')
    assert.equal(agentState(file, 15).state, expected)
  }
})

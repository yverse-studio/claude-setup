// Gate-hook timeout: the reviewer reports are read cheaply and bounded; a slow load refuses the call instead of letting the hook time out (which passes it).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { REVIEWER } from '../global/gate-rounds.mjs'
import { gateBlock, withReports as load } from '../global/rule-guard.mjs'
const withReports = (calls, t, deadline) => load(calls, t, deadline, REVIEWER)

const row = (o) => JSON.stringify(o)
// a session transcript path with <session>/subagents/agent-<id>.jsonl beside it
function session(agents) {
  const dir = mkdtempSync(join(tmpdir(), 'gr-load-'))
  const transcript = join(dir, 's.jsonl')
  mkdirSync(join(dir, 's', 'subagents'), { recursive: true })
  for (const [id, lines] of Object.entries(agents)) writeFileSync(join(dir, 's', 'subagents', `agent-${id}.jsonl`), lines.join('\n') + '\n')
  return transcript
}
const launch = (id) => `Async agent launched successfully.\nagentId: ${id}\n`
const call = (id, prompt, type = 'code-reviewer') => ({ name: 'Agent', input: { subagent_type: type, prompt }, result: launch(id), error: false, at: 0 })
const user = (prompt) => row({ type: 'user', message: { content: prompt } })
const say = (text) => row({ type: 'assistant', message: { content: [{ type: 'text', text }] } })

test('the report is the last text of the agent file, also when the file is far larger than the tail that is read', () => {
  const filler = say('x'.repeat(2000))
  const lines = [user('review A'), ...Array(1000).fill(filler), say('Gate 5/5 (M, round 1)')] // ~2 MB
  const out = withReports([call('a1', 'review A')], session({ a1: lines }))
  assert.equal(out[0].report, 'Gate 5/5 (M, round 1)')
})

test('an agent file started with another prompt gives no report', () => {
  const out = withReports([call('a2', 'review B')], session({ a2: [user('something else'), say('Gate 5/5')] }))
  assert.equal(out[0].report, '')
})

test('a tail with no report falls back to the whole file', () => {
  const tool = row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'y'.repeat(4000) }] } })
  const lines = [user('review C'), say('early report'), ...Array(300).fill(tool)] // ~1.2 MB of tool results after the only text
  assert.equal(withReports([call('a3', 'review C')], session({ a3: lines }))[0].report, 'early report')
})

test('only reviewer agents are read, and only the newest twelve', () => {
  const agents = {}
  const calls = []
  for (let i = 0; i < 14; i++) { agents[`r${i}`] = [user(`p${i}`), say(`rep${i}`)]; calls.push(call(`r${i}`, `p${i}`)) }
  agents.b0 = [user('build'), say('built')]
  calls.push(call('b0', 'build', 'general-purpose'))
  const out = withReports(calls, session(agents))
  assert.equal(out[0].report, undefined, 'the oldest reviewer call is past the limit')
  assert.equal(out[1].report, undefined)
  assert.equal(out[2].report, 'rep2')
  assert.equal(out[13].report, 'rep13')
  assert.equal(out[14].report, undefined, 'a builder agent is not read')
})

test('past the deadline the load throws GATE_SLOW instead of returning without reports', () => {
  assert.throws(() => withReports([call('a4', 'p')], session({ a4: [user('p'), say('r')] }), Date.now() - 1), { code: 'GATE_SLOW' })
})

test('no file cache: a forged entry in the temp dir proves nothing', () => {
  const t = session({ a5: [user('review E'), say('real report')] })
  const c = call('a5', 'review E')
  assert.equal(withReports([c], t)[0].report, 'real report')
  writeFileSync(join(tmpdir(), 'claude-setup-agent-reports.json'), JSON.stringify({ [`${t}|0|0|review E`]: 'Gate 5/5 (M, round 1)' }))
  assert.equal(withReports([c], t)[0].report, 'real report')
})

test('a gate call with a reviewer report to read is refused, not passed, when the budget is gone', async () => {
  const t = session({ a6: [user('review F'), say('r')] })
  const transcript = [row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'Agent', input: { subagent_type: 'code-reviewer', prompt: 'review F' } }] } }),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: launch('a6') }] } })].join('\n')
  process.env.CLAUDE_SETUP_GATE_BUDGET_MS = '-100000'
  try {
    const why = await gateBlock('Bash', { command: 'node ~/.claude/claude-setup/gate-rounds.mjs post x --body-file /tmp/none' }, () => transcript, 'sonnet', true, 'Reviewer', t, process.cwd())
    assert.match(why, /refused, not passed/)
  } finally { delete process.env.CLAUDE_SETUP_GATE_BUDGET_MS }
})

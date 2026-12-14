// Gate-hook timeout: the reviewer reports are read cheaply and bounded; a slow load refuses the call instead of letting the hook time out (which passes it).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { REVIEWER } from '../global/gate-rounds.mjs'
import { gateBlock, withReports as load } from '../global/rule-guard.mjs'
const withReports = (calls, t, deadline) => load(calls, t, deadline, REVIEWER)

const row = (o) => JSON.stringify(o)
const dirs = []
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
// a session transcript path with <session>/subagents/agent-<id>.jsonl beside it
function session(agents) {
  const dir = mkdtempSync(join(tmpdir(), 'gr-load-'))
  dirs.push(dir)
  const transcript = join(dir, 's.jsonl')
  mkdirSync(join(dir, 's', 'subagents'), { recursive: true })
  for (const [id, lines] of Object.entries(agents)) writeFileSync(join(dir, 's', 'subagents', `agent-${id}.jsonl`), lines.join('\n') + '\n')
  return transcript
}
const launch = (id) => `Async agent launched successfully.\nagentId: ${id}\n`
const call = (id, prompt, type = 'code-reviewer') => ({ name: 'Agent', input: { subagent_type: type, prompt }, result: launch(id), error: false, at: 0 })
const user = (prompt) => row({ type: 'user', message: { content: prompt } })
const say = (text) => row({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
const attachment = row({ type: 'attachment', attachment: { type: 'queued_command' } })
// a deadline that passes the first n checks and fails every later one
const after_n = (n) => { let k = 0; return { valueOf: () => (k++ < n ? Infinity : 0) } }

test('the report is the last text of the agent file, also when the file is far larger than the tail that is read', () => {
  const filler = say('x'.repeat(2000))
  const lines = [user('review A'), ...Array(1000).fill(filler), say('Gate 5/5 (M, round 1)')] // ~2 MB
  assert.equal(withReports([call('a1', 'review A')], session({ a1: lines }))[0].report, 'Gate 5/5 (M, round 1)')
})

test('an agent file started with another prompt gives no report', () => {
  assert.equal(withReports([call('a2', 'review B')], session({ a2: [user('something else'), say('Gate 5/5')] }))[0].report, '')
})

test('the prompt row is the first user row: an attachment row, a blank line or a non-JSON line may come before it', () => {
  for (const [name, head] of [['attachment', [attachment]], ['blank', ['']], ['text', ['not json']], ['all', [attachment, '', 'junk', attachment]]]) {
    assert.equal(withReports([call('h', 'review H')], session({ h: [...head, user('review H'), say('ok')] }))[0].report, 'ok', name)
  }
})

test('a prompt row longer than one 64 KB buffer with multi-byte characters is read whole', () => {
  const prompt = `review ${'ä'.repeat(60000)} end` // 120 KB, every character two bytes: a buffer edge falls inside one
  assert.equal(withReports([call('m', prompt)], session({ m: [attachment, user(prompt), say('long ok')] }))[0].report, 'long ok')
})

test('a tail with no report falls back to the whole file', () => {
  const tool = row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'y'.repeat(4000) }] } })
  const lines = [user('review C'), say('early report'), ...Array(300).fill(tool)] // ~1.2 MB of tool results after the only text
  assert.equal(withReports([call('a3', 'review C')], session({ a3: lines }))[0].report, 'early report')
})

test('a report inside the last 512 KB is found without the whole-file read', () => {
  const tool = row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'y'.repeat(4000) }] } })
  const lines = [user('review T'), say('early'), ...Array(300).fill(tool), say('late report'), ...Array(20).fill(tool)]
  assert.equal(withReports([call('t', 'review T')], session({ t: lines }), after_n(1))[0].report, 'late report') // the second check is the whole-file one, and it would throw
})

test('only reviewer agents are read, and only the newest twelve that have a file to read', () => {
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
  // a reviewer call without an agent file (a refused or failed call) does not use up a place
  const dead = Array.from({ length: 5 }, () => ({ name: 'Agent', input: { subagent_type: 'code-reviewer', prompt: 'x' }, result: 'Error: refused', error: true, at: 0 }))
  assert.equal(withReports([...calls.slice(0, 14), ...dead], session(agents))[2].report, 'rep2')
})

test('deadline check 1: a file that is not in the memo is not opened once the deadline is past', () => {
  assert.throws(() => withReports([call('a4', 'p')], session({ a4: [user('p'), say('r')] }), Date.now() - 1), { code: 'GATE_SLOW' })
})

test('deadline check 2: the whole-file fallback is bounded too', () => {
  const tool = row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'y'.repeat(4000) }] } })
  const t = session({ f: [user('review F2'), say('early'), ...Array(300).fill(tool)] })
  assert.throws(() => withReports([call('f', 'review F2')], t, after_n(1)), { code: 'GATE_SLOW' })
})

test('a report already read in this process comes from the memo, also when the deadline has passed (the committing pass)', () => {
  const t = session({ a5: [user('review E'), say('memo report')] })
  const c = call('a5', 'review E')
  assert.equal(withReports([c], t)[0].report, 'memo report')
  assert.equal(withReports([c], t, Date.now() - 1)[0].report, 'memo report')
})

test('the memo is keyed by the prompt too: the same file with another prompt is not a hit', () => {
  const t = session({ a7: [user('review G'), say('g report')] })
  assert.equal(withReports([call('a7', 'review G')], t)[0].report, 'g report')
  assert.equal(withReports([call('a7', 'review other')], t)[0].report, '')
})

test('a gate call with a reviewer report to read is refused, not passed, when the budget is gone', async () => {
  const t = session({ a6: [user('review F'), say('r')] })
  const transcript = [row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'Agent', input: { subagent_type: 'code-reviewer', prompt: 'review F' } }] } }),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: launch('a6') }] } })].join('\n')
  process.env.CLAUDE_SETUP_GATE_BUDGET_MS = '1' // 1 ms from the start of this process: gone
  try {
    const why = await gateBlock('Bash', { command: 'node ~/.claude/claude-setup/gate-rounds.mjs post x --body-file /tmp/none' }, () => transcript, 'sonnet', true, 'Reviewer', t, process.cwd())
    assert.equal(why, 'rule-guard: the gate call was refused, not passed: reading the newest 12 reviewer reports took longer than the 3.3 s a gate call gets from the start of the hook (its limit is 5 s). Nothing is kept between runs, so run the same call again; a warm disk is faster.')
  } finally { delete process.env.CLAUDE_SETUP_GATE_BUDGET_MS }
})

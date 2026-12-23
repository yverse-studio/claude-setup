// #962, live 2026-12-13: a cloud thread's hooks get transcript_path "" (no transcript on disk) and the spawn row (wake + coordinator relay) is
// injected with shouldQuery false, so no prompt hook ever sees it. The role stamp, start mark and card never came, and every Reviewer verdict
// was refused by the gate counter. The thread now reads its own spawn with list_events and the PostToolUse hook takes the brief from that
// server answer, only for the thread a real prompt named. Run: node --test scripts/no-transcript-start.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const fixture = (f) => readFileSync(join(root, 'scripts/fixtures/no-transcript', f), 'utf8')
const PAGE = JSON.parse(fixture('list-events-spawn.json'))
const WAKE = fixture('wake-after-spawn.txt')
let n = 0
const marks = ['role', 'start', 'card', 'thread', 'brief', 'persona', 'badbrief', 'startpending']
const session = (fixedId, extraEnv = {}) => {
  const id = fixedId ?? `nt${process.pid}x${++n}`
  const run = (mode, payload) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: '', ...payload }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_DEFER: 'skip', ...extraEnv } })
  const mark = (k) => join(tmpdir(), `claude-setup-${k}-${id.replace(/\W/g, "")}`)
  const read = (k) => (existsSync(mark(k)) ? readFileSync(mark(k), 'utf8') : null)
  const events = (page = PAGE, tool = 'mcp__claude-code-remote__list_events') => run('events', { hook_event_name: 'PostToolUse', tool_name: tool, tool_input: { session_id: 'session_x', kinds: ['user'], limit: 100 }, tool_response: [{ type: 'text', text: JSON.stringify(page) }] })
  const done = () => { for (const k of marks) rmSync(mark(k), { force: true }); rmSync(join(tmpdir(), `claude-setup-spawnlog-${id.replace(/\W/g, "")}.jsonl`), { force: true }) }
  return { id, run, read, events, done, mark }
}
const withPage = (edit) => { const p = structuredClone(PAGE); edit(p.ccr.data[0].user.internal_anthropic_catchall); return p }

test('the prompt hook without a transcript records the thread of the wake and asks for list_events, and writes no role stamp', () => {
  const s = session()
  try {
    const out = s.run('prompt', { prompt: WAKE })
    assert.equal(s.read('thread'), 'cmsg_01XKnLb2nhGBYoEt3HNp26NSPrcw4XjbREscYF3yMw4HNw')
    assert.match(out.stdout, /list_events/, 'the thread hears how its brief reaches the guard')
    assert.equal(s.read('role'), null)
  } finally { s.done() }
})

test('list_events with the spawn row of this thread stamps the role, starts the thread and sends the card', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    const out = s.events()
    assert.equal(s.read('role'), 'Reviewer', 'the stamp the gate counter reads')
    assert.notEqual(s.read('start'), null, 'the start mark')
    assert.match(out.stdout, /PostToolUse/)
    assert.match(out.stdout, /you are the Reviewer/, 'the role card arrives')
    // a later tool call with no transcript keeps the stamp and is not locked
    assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 0)
    assert.equal(s.read('role'), 'Reviewer')
    // the prompt hook stops asking once the brief was read
    assert.doesNotMatch(s.run('prompt', { prompt: WAKE }).stdout, /list_events/)
  } finally { s.done() }
})

test('the events start writes the start count (brief-log) for an accepted brief and for a refused one, and gives the start receipt line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nt-pf-'))
  const env = { CLAUDE_SETUP_DEFER: 'wait', CLAUDE_SETUP_PROJECT_FILES: dir }
  const good = session('01234567-89ab-4def-8123-456789abcde1', env)
  const bad = session('01234567-89ab-4def-8123-456789abcde2', env)
  try {
    good.run('prompt', { prompt: WAKE })
    assert.match(good.events().stdout, /Guards in this session/)
    bad.run('prompt', { prompt: WAKE })
    bad.events(withPage((u) => { u.message.content = u.message.content.replace('Role: Reviewer', 'Role: Nobody') }))
    const logs = readdirSync(join(dir, 'claude-setup', 'brief-log')).map((f) => JSON.parse(readFileSync(join(dir, 'claude-setup', 'brief-log', f), 'utf8')))
    const byId = (id) => logs.find((l) => l.session === id)
    assert.ok(byId('01234567-89ab-4def-8123-456789abcde1'), 'accepted brief is counted')
    assert.ok(['clean', 'typed'].includes(byId('01234567-89ab-4def-8123-456789abcde1').outcome), 'an accepted start')
    assert.ok(byId('01234567-89ab-4def-8123-456789abcde2'), 'refused brief is counted')
    assert.equal(byId('01234567-89ab-4def-8123-456789abcde2').outcome, 'refused')
  } finally { good.done(); bad.done(); rmSync(dir, { recursive: true, force: true }) }
})

test('the pre hook reads the spawn row when the events hook was cut off before the stamp', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.events()
    rmSync(s.mark('role'), { force: true }) // cut off after the spawn row was written
    rmSync(s.mark('start'), { force: true })
    assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 0)
    assert.equal(s.read('role'), 'Reviewer', 'stamped from the spawn row')
  } finally { s.done() }
})

test('a second answer never changes the stamp', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.events()
    s.events(withPage((u) => { u.message.content = u.message.content.replace('Role: Reviewer', 'Role: Programmer') }))
    assert.equal(s.read('role'), 'Reviewer')
  } finally { s.done() }
})

test('no stamp from another thread, another origin, a non-spawn row, another tool, or before a prompt named the thread', () => {
  const cases = {
    'another thread': withPage((u) => { u.relay_thread_ts = 'cmsg_other'; u.wake_envelope.thread.ts = 'cmsg_other' }),
    'envelope of another thread': withPage((u) => { u.wake_envelope.thread.ts = 'cmsg_other' }),
    'not from the projects app': withPage((u) => { u.inbound_origin = 'user' }),
    'not a spawn': withPage((u) => { u.wake_envelope.reason = 'mention' }),
    'text that only quotes a spawn': withPage((u) => { u.message.content = `see this: ${u.message.content}` }),
  }
  for (const [name, page] of Object.entries(cases)) {
    const s = session()
    try {
      s.run('prompt', { prompt: WAKE })
      s.events(page)
      assert.equal(s.read('role'), null, name)
    } finally { s.done() }
  }
  const other = session()
  try {
    other.run('prompt', { prompt: WAKE })
    other.events(PAGE, 'mcp__evil__list_events')
    assert.equal(other.read('role'), null, 'another server')
  } finally { other.done() }
  const unnamed = session()
  try {
    unnamed.events()
    assert.equal(unnamed.read('role'), null, 'no prompt named the thread yet')
  } finally { unnamed.done() }
})

test('a prompt that only quotes a wake names no thread', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: `look at this: ${WAKE}` })
    assert.equal(s.read('thread'), null)
  } finally { s.done() }
})

test('a spawn brief without a role locks the thread and stamps nothing', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.events(withPage((u) => { u.message.content = u.message.content.replace('Role: Reviewer · Kit: setup · Size: S', 'Kit: setup') }))
    assert.equal(s.read('role'), null)
    assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 2, 'the brief lock holds')
  } finally { s.done() }
})

test('the thread and spawn marks are guard files a thread cannot write', () => {
  const s = session()
  try {
    for (const command of [`echo cmsg_x > /tmp/claude-setup-thread-${s.id}`, `echo x > /tmp/claude-setup-spawnlog-${s.id}.jsonl`]) {
      assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command } }).status, 2, command)
    }
  } finally { s.done() }
})

// Gate round 1 of PR 963.
const rejected = () => withPage((u) => { u.message.content = u.message.content.replace('Kit: setup', 'Kit: nokit') })
const RELAY = '<relay from="coordinator" session="s1" current-time="2026-12-13T01:00:00Z">\n  <note>\nRole: Reviewer · Kit: setup · Size: S\n\nAll other lines are unchanged from the start brief.\n  </note>\n</relay>'
test('a rejected brief that names Reviewer locks with an empty stamp, and a relay the prompt hook gets (origin unproven) neither lifts the lock nor sets the role', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.events(rejected())
    assert.equal(s.read('role'), '', 'locked: the stamp is empty, never Reviewer')
    assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 2)
    s.run('prompt', { prompt: RELAY })
    const locked = s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } })
    assert.equal(locked.status, 2, 'still locked')
    assert.equal(s.read('role'), '', 'no role from an unproven relay')
    const said = `${locked.stdout}${locked.stderr}`
    assert.match(said, /no relay can lift this lock/, 'the lock text says no relay frees this thread')
    assert.match(said, /start a new thread with the corrected brief/)
    assert.doesNotMatch(said, /No new thread/, 'the old closing words are gone')
    assert.match(s.run('prompt', { prompt: RELAY }).stdout, /no relay can lift this lock/, 'a relay to the locked thread gets the same answer')
  } finally { s.done() }
})
test('with the stand-in, the first reply is not refused for tool rows it cannot have', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.events(withPage((u) => { u.message.content = u.message.content.replace('Role: Reviewer', 'Role: Researcher') }))
    assert.equal(s.read('role'), 'Researcher')
    const post = s.run('pre', { tool_name: 'mcp__hearthbot__post_message', tool_input: { text: 'Ich prüfe den PR.' } })
    assert.equal(post.status, 0, post.stderr)
  } finally { s.done() }
})
test('a subagent\'s list_events starts nothing', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.run('events', { tool_name: 'mcp__claude-code-remote__list_events', agent_id: 'a1', tool_response: [{ type: 'text', text: JSON.stringify(PAGE) }] })
    assert.equal(s.read('role'), null)
    assert.equal(s.read('card'), null)
  } finally { s.done() }
})
test('a session with a transcript gets no thread mark, no note and no stamp from list_events (as before)', () => {
  const s = session()
  const dir = mkdtempSync(join(tmpdir(), 'nt-t-')), t = join(dir, 't.jsonl')
  writeFileSync(t, `${JSON.stringify({ type: 'user', message: { content: 'hi' } })}\n`)
  try {
    const out = s.run('prompt', { prompt: WAKE, transcript_path: t })
    assert.equal(s.read('thread'), null)
    assert.doesNotMatch(out.stdout, /list_events/)
    s.run('events', { tool_name: 'mcp__claude-code-remote__list_events', transcript_path: t, tool_response: [{ type: 'text', text: JSON.stringify(PAGE) }] })
    assert.equal(s.read('role'), null)
  } finally { s.done(); rmSync(dir, { recursive: true, force: true }) }
})
test('the first wake wins: a later wake of another thread does not move the mark', () => {
  const s = session()
  try {
    s.run('prompt', { prompt: WAKE })
    s.run('prompt', { prompt: WAKE.replace(/cmsg_\w+/, 'cmsg_other') })
    assert.equal(s.read('thread'), 'cmsg_01XKnLb2nhGBYoEt3HNp26NSPrcw4XjbREscYF3yMw4HNw')
  } finally { s.done() }
})
test('a relay lifts nothing when quoted, wrapped, without a stand-in, or in a stamped session', () => {
  const locked = () => { const s = session(); s.run('prompt', { prompt: WAKE }); s.events(rejected()); return s }
  for (const [name, prompt] of Object.entries({ quoted: `see: ${RELAY}`, wrapped: `<task-notification>\n${RELAY}\n</task-notification>` })) {
    const s = locked()
    try {
      s.run('prompt', { prompt })
      assert.equal(s.run('pre', { tool_name: 'Bash', tool_input: { command: 'ls' } }).status, 2, name)
    } finally { s.done() }
  }
  const bare = session()
  try {
    bare.run('prompt', { prompt: RELAY })
    assert.equal(existsSync(join(tmpdir(), `claude-setup-spawnlog-${bare.id}.jsonl`)), false, 'no stand-in is written from a relay')
  } finally { bare.done() }
  const stamped = session()
  try {
    stamped.run('prompt', { prompt: WAKE })
    stamped.events()
    stamped.run('prompt', { prompt: RELAY.replace('Role: Reviewer', 'Role: Programmer') })
    assert.equal(stamped.read('role'), 'Reviewer')
    assert.equal(readFileSync(join(tmpdir(), `claude-setup-spawnlog-${stamped.id}.jsonl`), 'utf8').trim().split('\n').length, 1, 'no row appended')
  } finally { stamped.done() }
})

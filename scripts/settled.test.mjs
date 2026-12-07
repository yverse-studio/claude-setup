// #873 slice 8 of the owner-regressions plan (#865): a thread's post renders SETTLED.md for the coordinator (active owner rows and the
// decisions files PREGATE-DOCS.md lists under type `decisions`), and a thread's request_decision waits for a Read of its current `rows <sha8>`.
// Gate goals G8.1 to G8.5; each was red on main before refreshSettled and settledUnread existed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { refreshSettled, renderSettled, buildCard, CARD_MAX } from '../global/card-render.mjs'
import { settledUnread } from '../global/rule-guard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
const ORH = '| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |\n|---|---|---|---|---|---|---|---|---|'
const row = (id, status = 'active', said = 'characters stand in A-pose, they look floating') => `| ${id} | 2026-12-06 | "${said}" | https://claude.ai/code/x#cmsg_01ABC | all | cmd: node ok.mjs | none, a number check | none, nothing replaced | ${status} |`
const list = (...rows) => ['## Rows', ORH, ...rows, '', '## Build scenes', '| Scene | Ref |', '|---|---|', ''].join('\n')
const DOCS = '| Type | Doc | Laptop path |\n|---|---|---|\n| decisions | CH_Luna/DECISIONS.md | CH_Luna/DECISIONS.md |\n| body | CH_Luna/README.md | |\n'
const NOW = new Date('2026-12-06T22:00:00Z')
const later = (s) => new Date(NOW.getTime() + s * 1000)

// A project-files folder: root holds the list, PREGATE-DOCS.md and the decisions file; the card folder is root/claude-setup.
function project({ rows = list(row('OR-01'), row('OR-02', 'retired https://claude.ai/x#cmsg_09')), docs = DOCS, decisions = '# Luna\n\n- 2026-12-01 hair stays copper, no bangs\n- 2026-12-02 eyes amber\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'settled-'))
  const out = join(dir, 'claude-setup')
  mkdirSync(out)
  if (rows !== null) writeFileSync(join(dir, 'OWNER-REGRESSIONS.md'), rows)
  if (docs !== null) writeFileSync(join(dir, 'PREGATE-DOCS.md'), docs)
  if (decisions !== null) { mkdirSync(join(dir, 'CH_Luna')); writeFileSync(join(dir, 'CH_Luna', 'DECISIONS.md'), decisions) }
  return { dir, out, file: join(out, 'SETTLED.md'), done: () => rmSync(dir, { recursive: true, force: true }) }
}
const age = (file, secs) => { const t = new Date(NOW.getTime() - secs * 1000); utimesSync(file, t, t) }
const head = (text) => text.split('\n')[0]
const hashOf = (text) => head(text).match(/· rows ([0-9a-f]{8})/)?.[1]

test('G8.1 a post renders SETTLED.md: one line per active row and decision line, each with its source path; a second post within 60 s does not rewrite it', () => {
  const p = project()
  try {
    assert.equal(refreshSettled(p.out, NOW), p.file)
    const text = readFileSync(p.file, 'utf8')
    assert.match(head(text), /^# Settled, 2026-12-06 22:00 UTC · settled 3 · rows [0-9a-f]{8};/, 'header: render time, count, rows hash')
    assert.match(text, /^- OR-01 .*A-pose.*OWNER-REGRESSIONS\.md ## Rows/m, 'the active row with its source')
    assert.doesNotMatch(text, /OR-02/, 'a retired row is not settled')
    assert.match(text, /^- 2026-12-01 hair stays copper, no bangs .*CH_Luna\/DECISIONS\.md, changed /m, 'a decision line with its source path and change time')
    assert.match(text, /^- 2026-12-02 eyes amber .*CH_Luna\/DECISIONS\.md/m)
    assert.doesNotMatch(text, /README\.md/, 'only type decisions is read')
    writeFileSync(join(p.dir, 'OWNER-REGRESSIONS.md'), list(row('OR-01'), row('OR-03')))
    age(p.file, 30)
    assert.equal(refreshSettled(p.out, NOW), null, 'younger than 60 s: skipped')
    assert.doesNotMatch(readFileSync(p.file, 'utf8'), /OR-03/)
    age(p.file, 61)
    assert.equal(refreshSettled(p.out, NOW), p.file, 'older: rewritten')
    assert.match(readFileSync(p.file, 'utf8'), /OR-03/)
  } finally { p.done() }
})

test('G8.1 only the last 30 lines of a decisions file, and only known paths below the project files', () => {
  const many = Array.from({ length: 40 }, (_, i) => `- decision ${i + 1}`).join('\n')
  const p = project({ decisions: many, docs: `${DOCS}| decisions | ../outside.md | |\n| decisions | /etc/passwd | |\n` })
  try {
    refreshSettled(p.out, NOW)
    const text = readFileSync(p.file, 'utf8')
    assert.doesNotMatch(text, /decision 10 /, 'line 10 is cut')
    assert.match(text, /decision 11 /, 'line 11 is the first of the last 30')
    assert.match(text, /decision 40 /)
    assert.doesNotMatch(text, /outside|passwd/, 'a path out of the project files is never read')
  } finally { p.done() }
})

test('G8.2 a missing list or a dead read leaves the old file and never throws', () => {
  const p = project()
  try {
    refreshSettled(p.out, NOW)
    const before = readFileSync(p.file, 'utf8')
    rmSync(join(p.dir, 'OWNER-REGRESSIONS.md'))
    age(p.file, 120)
    assert.equal(refreshSettled(p.out, NOW), null, 'missing list')
    assert.equal(readFileSync(p.file, 'utf8'), before)
    writeFileSync(join(p.dir, 'OWNER-REGRESSIONS.md'), list(row('OR-01'), row('OR-04')))
    rmSync(join(p.dir, 'CH_Luna', 'DECISIONS.md'))
    assert.equal(refreshSettled(p.out, NOW), null, 'a listed decisions file that cannot be read')
    assert.equal(readFileSync(p.file, 'utf8'), before)
    assert.equal(refreshSettled(join(p.dir, 'nope', 'claude-setup'), NOW), null, 'no folder at all')
    assert.equal(refreshSettled(null, NOW), null)
  } finally { p.done() }
  const none = project({ rows: null, docs: null, decisions: null })
  try {
    assert.equal(refreshSettled(none.out, NOW), null, 'nothing to settle: no file')
    assert.equal(existsSync(none.file), false)
  } finally { none.done() }
})

test('G8.2 a link out of the project files is never followed: as the decisions file, as a folder on the way, as the list', () => {
  const p = project()
  const away = mkdtempSync(join(tmpdir(), 'settled-away-'))
  try {
    writeFileSync(join(away, 'DECISIONS.md'), '- token abc outside\n')
    writeFileSync(join(away, 'OWNER-REGRESSIONS.md'), list(row('OR-07', 'active', 'outside list text that must stay out')))
    rmSync(join(p.dir, 'CH_Luna'), { recursive: true })
    mkdirSync(join(p.dir, 'CH_Luna'))
    symlinkSync(join(away, 'DECISIONS.md'), join(p.dir, 'CH_Luna', 'DECISIONS.md'))
    refreshSettled(p.out, NOW)
    assert.ok(!existsSync(p.file) || !readFileSync(p.file, 'utf8').includes('token abc'), 'a linked file')
    rmSync(join(p.dir, 'CH_Luna'), { recursive: true })
    symlinkSync(away, join(p.dir, 'CH_Luna'))
    refreshSettled(p.out, NOW)
    assert.ok(!existsSync(p.file) || !readFileSync(p.file, 'utf8').includes('token abc'), 'a linked folder on the way')
    rmSync(join(p.dir, 'CH_Luna'))
    writeFileSync(join(p.dir, 'PREGATE-DOCS.md'), '| Type | Doc | Laptop path |\n|---|---|---|\n')
    rmSync(join(p.dir, 'OWNER-REGRESSIONS.md'))
    symlinkSync(join(away, 'OWNER-REGRESSIONS.md'), join(p.dir, 'OWNER-REGRESSIONS.md'))
    refreshSettled(p.out, NOW)
    assert.ok(!existsSync(p.file) || !readFileSync(p.file, 'utf8').includes('outside list'), 'a linked list')
  } finally { p.done(); rmSync(away, { recursive: true, force: true }) }
})

test('G8.2 a project that never had a list renders its decisions alone, and again after a new decision', () => {
  const p = project({ rows: null })
  try {
    assert.equal(refreshSettled(p.out, NOW), p.file)
    const first = readFileSync(p.file, 'utf8')
    assert.match(first, /## Owner rows\n\n- none\n/)
    writeFileSync(join(p.dir, 'CH_Luna', 'DECISIONS.md'), '- 2026-12-01 hair stays copper, no bangs\n- 2026-12-02 eyes amber\n- 2026-12-03 freckles stay\n')
    age(p.file, 120)
    assert.equal(refreshSettled(p.out, NOW), p.file, 'no list is a normal state: rendered again')
    const second = readFileSync(p.file, 'utf8')
    assert.match(second, /freckles stay/)
    assert.notEqual(hashOf(second), hashOf(first))
  } finally { p.done() }
})

test('a decision line before a rule, a blank-looking line or an empty bullet stays a decision', () => {
  const p = project({ rows: null, decisions: '- d1 copper hair\n---\n- d2 amber eyes\n  \n- d3 freckles\n- \n- d4 no bangs\n' })
  try {
    refreshSettled(p.out, NOW)
    const text = readFileSync(p.file, 'utf8')
    for (const d of ['d1 copper hair', 'd2 amber eyes', 'd3 freckles', 'd4 no bangs']) assert.match(text, new RegExp(`^- ${d} `, 'm'), d)
    assert.match(head(text), /settled 4 /)
  } finally { p.done() }
})

test('a decisions file kept as a table: its header row is not a settled line', () => {
  const p = project({ decisions: '| Date | Decision |\n|---|---|\n| 2026-12-01 | hair copper |\n' })
  try {
    refreshSettled(p.out, NOW)
    const text = readFileSync(p.file, 'utf8')
    assert.doesNotMatch(text, /Date \| Decision/)
    assert.match(text, /hair copper/)
    assert.match(head(text), /settled 2 /, 'one row, one decision line')
  } finally { p.done() }
})

// A transcript line in the harness's shape: one tool_use, then its tool_result.
const use = (id, name, input) => JSON.stringify({ timestamp: NOW.toISOString(), message: { content: [{ type: 'tool_use', id, name, input }] } })
const res = (id, content) => JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const readOf = (file, text, id = 'r1') => [use(id, 'Read', { file_path: file }), res(id, text.split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n'))].join('\n')

test('G8.3 a request_decision with no Read of SETTLED.md is refused and names the file; after the Read it passes; with no SETTLED.md it passes', () => {
  const p = project()
  const env = { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.dir }
  try {
    const card = 'mcp__hearthbot__request_decision'
    assert.equal(settledUnread(card, '', env), null, 'no SETTLED.md: no refusal')
    refreshSettled(p.out, NOW)
    const text = readFileSync(p.file, 'utf8')
    assert.match(settledUnread(card, '', env), /SETTLED\.md/, 'no Read: refused, the file named')
    assert.match(settledUnread(card, use('x', 'Read', { file_path: join(p.dir, 'OWNER-REGRESSIONS.md') }), env), /SETTLED\.md/, 'a Read of another file does not count')
    assert.equal(settledUnread(card, readOf(p.file, text), env), null, 'after the Read it passes')
    const other = join(p.dir, 'notes.md')
    writeFileSync(other, text)
    assert.match(settledUnread(card, readOf(other, text), env), /SETTLED\.md/, 'a Read of another file holding the header does not count')
    assert.match(settledUnread(card, [use('b1', 'Bash', { command: `cat ${p.file}` }), res('b1', text)].join('\n'), env), /SETTLED\.md/, 'a non-Read call does not count')
    assert.match(settledUnread(card, [use('g1', 'Grep', { file_path: p.file, pattern: 'rows' }), res('g1', text)].join('\n'), env), /SETTLED\.md/, 'a non-Read tool on the same file does not count')
    const errored = JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: text }] } })
    assert.match(settledUnread(card, [use('e1', 'Read', { file_path: p.file }), errored].join('\n'), env), /SETTLED\.md/, 'an errored Read does not count')
    assert.equal(settledUnread('mcp__hearthbot__post_message', '', env), null, 'only the decision card is checked')
  } finally { p.done() }
})

test('G8.3 the hook: a request_decision is refused before the Read and passes after it', () => {
  const p = project()
  try {
    refreshSettled(p.out, NOW)
    const t = join(p.dir, 't.jsonl')
    const run = (transcript) => {
      writeFileSync(t, transcript)
      return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: p.dir, session_id: randomUUID(), transcript_path: t, tool_name: 'mcp__hearthbot__request_decision', tool_input: { question: 'Hair copper or black?', options: [] } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.dir, TMPDIR: p.dir } })
    }
    const refused = run('')
    assert.equal(refused.status, 2, refused.stderr)
    assert.match(refused.stderr, /SETTLED\.md/)
    const ok = run(readOf(p.file, readFileSync(p.file, 'utf8')))
    assert.doesNotMatch(ok.stderr, /SETTLED\.md/, ok.stderr)
  } finally { p.done() }
})

test('G8.1, G8.2 the hook: a post_message writes SETTLED.md, and with no list and no decisions it writes nothing and does not block', () => {
  const post = (dir) => {
    const t = join(dir, 't.jsonl')
    writeFileSync(t, '')
    return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: dir, session_id: randomUUID(), transcript_path: t, tool_name: 'mcp__hearthbot__post_message', tool_input: { text: 'working on it' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_PROJECT_FILES: dir, TMPDIR: dir } })
  }
  const p = project()
  const none = project({ rows: null, docs: null, decisions: null })
  try {
    const r = post(p.dir)
    assert.notEqual(r.status, 2, r.stderr)
    assert.match(readFileSync(p.file, 'utf8'), /OR-01/)
    const n = post(none.dir)
    assert.notEqual(n.status, 2, n.stderr)
    assert.equal(existsSync(none.file), false)
  } finally { p.done(); none.done() }
})

test('settled 0 asks no Read first', () => {
  const p = project({ rows: list(row('OR-02', 'retired https://claude.ai/x#cmsg_09')), docs: null, decisions: null })
  try {
    refreshSettled(p.out, NOW)
    assert.match(head(readFileSync(p.file, 'utf8')), /settled 0/)
    assert.equal(settledUnread('mcp__hearthbot__request_decision', '', { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.dir }), null)
  } finally { p.done() }
})

test('G8.5 a re-render with the same lines keeps the hash, so the earlier Read still counts; an added row needs a new Read', () => {
  const p = project()
  const env = { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.dir }
  try {
    refreshSettled(p.out, NOW)
    const first = readFileSync(p.file, 'utf8')
    const transcript = readOf(p.file, first)
    age(p.file, 120)
    utimesSync(join(p.dir, 'OWNER-REGRESSIONS.md'), later(5), later(5)) // touched, same text
    refreshSettled(p.out, later(120))
    const second = readFileSync(p.file, 'utf8')
    assert.notEqual(head(second), head(first), 'a new render time')
    assert.equal(hashOf(second), hashOf(first), 'the same rows hash')
    assert.equal(settledUnread('mcp__hearthbot__request_decision', transcript, env), null, 'the earlier Read still counts')
    writeFileSync(join(p.dir, 'OWNER-REGRESSIONS.md'), list(row('OR-01'), row('OR-05', 'active', 'the walk cycle slides on the floor tiles')))
    age(p.file, 120)
    refreshSettled(p.out, later(300))
    assert.notEqual(hashOf(readFileSync(p.file, 'utf8')), hashOf(first), 'an added row changes the hash')
    assert.match(settledUnread('mcp__hearthbot__request_decision', transcript, env), /SETTLED\.md/, 'the old Read no longer counts')
  } finally { p.done() }
})

test('renderSettled: no rows and no decisions says so; lines are data with no line breaks', () => {
  const t = renderSettled({ rows: [], decisions: [], now: NOW })
  assert.match(head(t), /settled 0 · rows [0-9a-f]{8}/)
  const d = renderSettled({ rows: [], decisions: [{ path: 'a/DECISIONS.md', mtime: NOW, lines: ['two\u2028lines'] }], now: NOW })
  assert.match(d, /^- two lines /m)
})

test('G8.4 the card holds the Settled line and the header part and stays under 7,600', () => {
  assert.equal(CARD_MAX, 7600)
  const line = 'Thread starts, last 7 days (as of 2026-11-22): 7, started 6 (6 self-filled), refused 1, wrong-model 0 (false starts 14%).'
  const card = buildCard({ teams, hash: 'abc12345', date: '2026-11-22', startsLine: line })
  assert.match(card, /^- Settled: [^\n]*SETTLED\.md[^\n]*not asked again[^\n]*\[guard: settled-read\]/m)
  assert.ok(card.includes('`Luna · card <hash> · plan <done>/<all> · board <n> open · settled <n>`'), 'the header part')
  assert.ok(card.length < CARD_MAX, String(card.length))
})

test('docs/character-workflow.md names the decisions row of PREGATE-DOCS.md, and project-manager.md keeps the DECISIONS.md read duty', () => {
  const cw = readFileSync(join(root, 'docs/character-workflow.md'), 'utf8')
  assert.match(cw.split('**Owner decisions')[1].split('\n')[0], /\| decisions \|[^\n]*PREGATE-DOCS\.md/)
  const pm = readFileSync(join(root, '.claude/skills/operator/roles/project-manager.md'), 'utf8')
  assert.match(pm, /SETTLED\.md[^\n]*DECISIONS\.md[^\n]*docs\/character-workflow\.md/)
})

test('project-manager.md Facts: a list, a thread number or memory is a pointer; the fact is the section it names, read this turn', () => {
  const pm = readFileSync(join(root, '.claude/skills/operator/roles/project-manager.md'), 'utf8')
  const facts = pm.split('## Facts, roles and dependencies')[1].split('\n## ')[0]
  assert.match(facts, /pointer[^\n]*section[^\n]*read this turn/)
})

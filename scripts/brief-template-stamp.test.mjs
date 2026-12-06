// #872 (slice 7 of #865): a brief carries `Template: <role> <hash8>`; one without it is `typed` (the thread renders the block and starts), logged and counted.
// Run: node --test scripts/brief-template-stamp.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BRIEF_FIELDS, TEMPLATE_HASHES, templateHash } from '../global/team-guard.mjs'
import { briefCheck } from '../global/rule-guard.mjs'
import { briefFile, buildBrief } from './brief.mjs'
import { briefSection, logStart, startOutcome, statsLine, startsWeek } from '../global/card-render.mjs'

process.env.PLAN_FILE = '/nonexistent/PLAN.json'
const root = join(fileURLToPath(import.meta.url), '..', '..')
const check = (brief) => briefCheck(`<wake reason="spawn"><relay>${brief}</relay></wake>`, root)
const built = () => buildBrief({ role: 'Programmer', kit: 'setup', size: 'S', item: 'new', plan: 'n/a, size S', acceptance: 'the test passes', threads: 'list_threads checked, none open on this topic', priorArt: 'x/y -> adapt, because it exists', done: 'tests pass', stop: '3 rounds', what: 'x', start: 'the issue' }).brief
const without = (b) => b.split('\n').filter((l) => !/^Template:/.test(l)).join('\n')
const withHash = (b, h) => b.replace(/^Template: (\S+) \S+/m, `Template: $1 ${h}`)

test('G7.1: briefs/<role>.md and brief.mjs start with the same Template line, whose hash is TEMPLATE_HASHES[0]; the constant follows the tpl cells', () => {
  const hash = createHash('sha256').update(BRIEF_FIELDS.map((f) => f.tpl).join('\n')).digest('hex').slice(0, 8)
  assert.equal(templateHash(), hash)
  assert.equal(TEMPLATE_HASHES[0], hash, 'a changed tpl cell moves the old hash to [1] and the new one to [0]')
  assert.equal(TEMPLATE_HASHES.length, 2)
  const file = briefFile('Programmer').match(/```\n([\s\S]*?)\n```/)[1]
  assert.equal(file.split('\n')[0], `Template: Programmer ${hash}`)
  assert.equal(built().split('\n')[0], `Template: Programmer ${hash}`)
})

test('G7.2: a complete brief without the line starts as typed: the note holds the rendered block and the word typed, the log says typed', async () => {
  assert.doesNotMatch(await check(built()), /typed/i, 'a stamped brief is as before')
  const out = await check(without(built()))
  assert.doesNotMatch(out, /^Brief check/)
  assert.match(out, /^Brief typed\b/m)
  assert.match(out, /Template: Programmer [0-9a-f]{8}/, 'the rendered block carries the stamp')
  assert.match(out, /Item: new/, 'the found values stand in the block')
  assert.equal(startOutcome(out).outcome, 'typed')
})

test('G7.3: a brief stamped with the previous hash is clean; any other hash is typed (with two different hashes in the constant)', async () => {
  const was = [...TEMPLATE_HASHES]
  try {
    TEMPLATE_HASHES[1] = '1234abcd' // the module's own array: the guard reads the same one
    assert.doesNotMatch(await check(withHash(built(), '1234abcd')), /Brief typed/, 'the previous hash is clean')
    assert.doesNotMatch(await check(withHash(built(), was[0])), /Brief typed/, 'the current hash is clean')
    assert.match(await check(withHash(built(), 'deadbeef')), /^Brief typed\b/m)
    assert.match(await check(without(built())), /^Brief typed\b/m)
  } finally { TEMPLATE_HASHES[1] = was[1] }
})

const REVIEWER = ['Role: Reviewer · Kit: setup · Size: S', 'Item: #872', 'Plan: n/a, size S', 'Acceptance: the verdict', 'Model: x', 'Skills: .claude/skills/operator/roles/reviewer.md', 'Threads: list_threads checked, none open on this topic',
  'Prior art: .claude/skills/operator/gate.md and the setup kit\'s checks (docs/TEAMS.md, Kits) -> adapt, because the gate rules exist', 'Round: 2', 'Asset: yverse-studio/claude-setup#902', 'Done when: a verdict comment', 'Stop when: 3 rounds', 'Start: read MEMORY.md first',
  'Judge the head sha and post the verdict as one comment.'].join('\n')

test('a typed Reviewer brief keeps Round and Asset in the block, and the note says the task text still holds', async () => {
  const out = await check(REVIEWER)
  assert.match(out, /^Brief typed\b[^\n]*the task text and every other line of the brief still hold/m)
  assert.match(out, /^Round: 2$/m)
  assert.match(out, /^Asset: yverse-studio\/claude-setup#902$/m)
  assert.doesNotMatch(out, /^Judge the head sha/m, 'the free task line stays in the brief, not in the block')
})

test('a typed short-form brief (the card\'s form, task as a free line) is typed and its task line is not claimed by the block', async () => {
  const short = ['Role: Programmer · Kit: setup · Size: S', 'Model: x', 'Item: new', 'Plan: n/a, size S', 'Acceptance: tests pass', 'Prior art: a/b -> adapt, because it exists', 'Fix the typo in README.'].join('\n')
  const out = await check(short)
  assert.match(out, /^Brief typed\b/m)
  assert.match(out, /still hold/)
  assert.doesNotMatch(out, /Fix the typo/)
})

test('a found value with angle brackets stays in the typed block; an untouched placeholder is dropped', async () => {
  const out = await check(without(built()).replace(/^Acceptance:.*$/m, 'Acceptance: render the <div> and see it').replace(/^Threads:.*$/m, 'Threads: <list_threads result>'))
  const block = out.split('\n').slice(out.split('\n').findIndex((l) => /^Template:/.test(l)))
  assert.ok(block.includes('Acceptance: render the <div> and see it'), 'a value with <div> is kept')
  assert.ok(!block.some((l) => /^Threads:/.test(l)), 'a line that is only a placeholder is dropped')
})

test('the typed note comes last, after a Brief repair note', async () => {
  const out = await check(without(built()).replace(/^Threads:.*\n/m, '').replace(/^Prior art:.*\n/m, ''))
  assert.ok(out.indexOf('Brief repair') >= 0 && out.indexOf('Brief typed') > out.indexOf('Brief repair'), out)
})

test('a found value with (n) numbering or ". Do no work" is rewritten, so a refusal template gives one reason per gap', async () => {
  const out = await check(without(built()).replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, '').replace(/^Acceptance:.*$/m, 'Acceptance: first (1) then (2) ok. Do no work twice'))
  assert.match(out, /^Brief check/)
  assert.match(out, /^Acceptance: first \[1\] then \[2\] ok; Do no work twice$/m)
  assert.deepEqual(startOutcome(out).reasons.filter((r) => /first|\[1\]|Do no work/.test(r)), [])
})

test('a typed start that also repaired lines logs them next to the typed reason', () => {
  const o = startOutcome('Brief repair (no block): the brief lacks Skills, Start. Work as if it read: x\nBrief typed (no valid Template line, #872): y')
  assert.equal(o.outcome, 'typed')
  assert.deepEqual(o.reasons, ['no valid Template line', 'Skills', 'Start'])
})

test('G7.4: a typed brief with a judgment gap locks, and the lock text holds the rendered block with the found values in place', async () => {
  const out = await check(without(built()).replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, ''))
  assert.match(out, /^Brief check/)
  assert.match(out, /Template: Programmer [0-9a-f]{8}/)
  assert.match(out, /^Acceptance: the test passes$/m, 'a value that was found is filled in')
  assert.match(out, /^Item: <issue #n, M<n> or new>$/m, 'the gap stays the placeholder')
})

test('G7.5: statsLine and the 7-day line count typed', () => {
  const out = mkdtempSync(join(tmpdir(), 'brief-log-'))
  const sid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
  logStart({ session: sid(1), ...startOutcome('') }, out)
  logStart({ session: sid(2), ...startOutcome('Brief typed (no Template line): x') }, out)
  assert.match(statsLine(out), /^starts 2: started 2 \(0 self-filled, 1 typed\)/)
  assert.match(startsWeek(out), /1 typed/)
  rmSync(out, { recursive: true, force: true })
})

test('the card says a planned slice\'s brief is the plan issue block, as is; the Planner playbook names the block and the check', () => {
  assert.match(briefSection(), /Planned slice: its plan issue's `## Brief`, as is/)
  const planner = readFileSync(join(root, '.claude/skills/operator/roles/planner.md'), 'utf8')
  assert.match(planner, /`## Brief` block rendered by `node scripts\/brief\.mjs`[^\n]*team-guard\.mjs check/)
})

const bold = (b) => b.split('\n').map((l) => l.replace(/^([A-Z][\w -]*?):/, '**$1:**')).join('\n')

test('a typed brief with bold keys: the note holds the real Role line and the found values', async () => {
  const out = await check(bold(without(built())))
  assert.match(out, /^Brief typed\b/m)
  assert.match(out, /^Role: Programmer · Kit: setup · Size: S$/m)
  assert.match(out, /^Item: new$/m)
  assert.match(out, /^Acceptance: the test passes$/m)
})

test('a typed bold-key brief that locks: found values in place, the gap stays the placeholder', async () => {
  const out = await check(bold(without(built()).replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, '')))
  assert.match(out, /^Brief check/)
  assert.match(out, /^Role: Programmer · Kit: setup · Size: M$/m)
  assert.match(out, /^Acceptance: the test passes$/m)
  assert.match(out, /^Item: <issue #n, M<n> or new>$/m)
})

// Round 4 (plan 2026-12-06-pr902-round4-director.md): the found lines are split by one expression and never judged by their value's first character.
const SHAPES = { plain: (k, v) => `${k}: ${v}`, boldIn: (k, v) => `**${k}:** ${v}`, boldOut: (k, v) => `**${k}**: ${v}`, dash: (k, v) => `- ${k}: ${v}`, quote: (k, v) => `> **${k}:** ${v}` }
const VALUES = [['Done when', '`node --test scripts/x.test.mjs` passes'], ['Acceptance', '**must** pass on the phone'], ['Plan', '*n/a*, size S'], ['Skills', '_see_ .claude/skills/operator/roles/programmer.md'],
  ['Start', 'read MEMORY.md first, then my_file_name.md'], ['Prior art', '`global/rule_guard.mjs` -> adapt, because it exists'], ['Acceptance', 'render the <div> and see it'], ['Done when', 'the <div> renders **bold**'], ['Stop when', '- 3 rounds']]

test('table: every key shape times every value keeps the value byte for byte, as a typed start and as a lock', async () => {
  for (const [shape, fmt] of Object.entries(SHAPES)) for (const [key, value] of VALUES) {
    const swap = (b) => b.replace(new RegExp(`^${key}:.*$`, 'm'), fmt(key, value))
    const typed = await check(swap(without(built())))
    assert.match(typed, /^Brief typed\b/m, `${shape} ${key}`)
    assert.ok(typed.split('\n').includes(`${key}: ${value}`), `typed ${shape} ${key}: ${value}\n${typed}`)
    const lock = await check(swap(without(built()).replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, '')))
    assert.match(lock, /^Brief check/, `${shape} ${key}: locks`)
    assert.ok(lock.split('\n').includes(`${key}: ${value}`), `lock ${shape} ${key}: ${value}\n${lock}`)
    assert.ok(lock.split('\n').includes('Item: <issue #n, M<n> or new>'), `${shape} ${key}: the gap stays the placeholder`)
  }
})

test('table: an untouched placeholder is dropped from the typed note and stays in the lock; **Item: M50** and bold round lines render plain', async () => {
  const typed = await check(without(built()).replace(/^Threads:.*$/m, 'Threads: <list_threads result>'))
  assert.ok(!typed.split('\n').some((l) => /^Threads:/.test(l)), 'dropped from the typed note')
  const lock = await check(without(built()).replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, '').replace(/^Threads:.*$/m, 'Threads: <list_threads result>'))
  assert.ok(lock.split('\n').some((l) => /^Threads: </.test(l) && !/list_threads result/.test(l)), 'the lock shows the row\'s own placeholder')
  assert.ok((await check(without(built()).replace(/^Item:.*$/m, '**Item: M50**'))).split('\n').includes('Item: M50'))
  const gate = await check(`${REVIEWER}\n**Round:** 3\n**Asset:** \`yverse-studio/claude-setup#902\``)
  assert.ok(gate.split('\n').includes('Round: 3') && gate.split('\n').includes('Asset: `yverse-studio/claude-setup#902`'), gate)
})

test('round 5: an all-bold stamp line gives the plain Role line, the filled Gate and no Sheet row in a size M lock', async () => {
  const brief = without(built()).replace('Role: Programmer · Kit: setup · Size: S', '**Role:** Programmer · **Kit:** setup · **Size:** M').replace(/^Item:.*\n/m, '') + '\nGate: Reviewer · x before owner'
  const lock = await check(brief)
  assert.match(lock, /^Brief check/)
  assert.ok(lock.split('\n').includes('Role: Programmer · Kit: setup · Size: M'), lock)
  assert.ok(lock.split('\n').includes('Gate: Reviewer · x before owner'), 'the Gate value is in place')
  assert.ok(!lock.split('\n').some((l) => /^Sheet:/.test(l)), 'no Sheet row')
})

test('round 5: a CRLF brief renders the same typed block and the same lock as an LF brief', async () => {
  const lf = without(built())
  assert.equal(await check(lf.replace(/\n/g, '\r\n')), (await check(lf)).replace(/\r/g, ''))
  const lock = lf.replace('Size: S', 'Size: M').replace(/^Item:.*\n/m, '')
  assert.equal((await check(lock.replace(/\n/g, '\r\n'))).replace(/\r/g, ''), (await check(lock)).replace(/\r/g, ''))
})

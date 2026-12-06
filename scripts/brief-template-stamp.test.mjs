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

test('G7.3: a brief stamped with the previous hash is clean; any other hash is typed', async () => {
  assert.doesNotMatch(await check(withHash(built(), TEMPLATE_HASHES[1])), /Brief typed/)
  assert.match(await check(withHash(built(), 'deadbeef')), /^Brief typed\b/m)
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

test('G7.6: the card says the brief is the plan issue block, unchanged', () => {
  assert.match(briefSection(), /Planned slice: its plan issue's `## Brief`, as is/)
})

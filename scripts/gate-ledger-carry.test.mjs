// Carrying the rounds of a second ledger folder over (#1056): every counted round survives, in time order.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { lastRound, otherLedgerNote } from '../global/gate-rounds.mjs'
import { mergeFolders, mergeLedgers } from './gate-ledger-carry.mjs'

const real = (n, score, pass, at = `2026-12-25T1${n}:00:00Z`) => ({ n, score, pass, at })
const imported = (n) => ({ n, score: null, pass: false, at: 'imported' })
const led = (asset, rounds, extra = {}) => ({ asset, rounds, important: false, passed: rounds.some((r) => r.pass), director: null, card: null, picture: null, waived: null, ...extra })
const put = (dir, name, l) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(l)) }
const get = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))

test('mergeLedgers: the rounds of both sides, a real round beats an imported one, the higher round stands', () => {
  const home = led('o/r#240', [real(1, 3, false), real(2, 4.7, true), real(3, 4.6, true)])
  const other = led('o/r#240', [imported(1), imported(2), imported(3), real(4, 4.7, true)])
  const m = mergeLedgers(home, other)
  assert.deepEqual(m.rounds.map((r) => [r.n, r.score]), [[1, 3], [2, 4.7], [3, 4.6], [4, 4.7]])
  assert.equal(m.passed, true)
  assert.equal(mergeLedgers(other, home).rounds.at(1).score, 4.7, 'either direction keeps the real round')
})

// #222 on the laptop: round 1 was counted in both folders, two days apart, on two heads.
const OLD = real(1, 4.6, true, '2026-12-24T18:53:50.922Z'), NEW = real(1, 4.66, true, '2026-12-27T00:30:00.000Z')
test('two counted rounds with the same number both survive, numbered by time, and the report says so (#222)', () => {
  for (const m of [mergeLedgers(led('a', [OLD]), led('a', [NEW])), mergeLedgers(led('a', [NEW]), led('a', [OLD]))]) assert.deepEqual(m.rounds, [OLD, { ...NEW, n: 2 }])
  const root = mkdtempSync(join(tmpdir(), 'gate-merge-')), home = join(root, 'home'), other = join(root, 'other')
  put(home, 'o_r_222.json', led('o/r#222', [OLD])); put(other, 'o_r_222.json', led('o/r#222', [NEW]))
  const [line] = mergeFolders(other, home, { dry: true })
  assert.match(line, /round 1 -> 2, numbered anew by time: 1 = 4\.6, 2 = 4\.66/); assert.doesNotMatch(line, /unchanged/)
  mergeFolders(other, home)
  assert.deepEqual(get(home, 'o_r_222.json').rounds.map((r) => r.score), [4.6, 4.66])
  assert.match(mergeFolders(join(other, readdirSync(other)[0]), home, { dry: true })[0], /round 2 -> 2/, 'the same ledger again adds no third round')
})

test('a FAIL counted later under the same number is the last round, so it still blocks the merge', () => {
  const fail = { n: 1, score: null, pass: false, at: '2026-12-26T12:00:00Z' } // "Gate fail" without a number is a counted round too
  const m = mergeLedgers(led('a', [OLD]), led('a', [fail]))
  assert.deepEqual(m.rounds.map((r) => [r.n, r.pass]), [[1, true], [2, false]])
  assert.equal(lastRound(m), 2); assert.equal(m.rounds.at(-1).pass, false, 'the last round of a named asset decides')
})

test('a side that started again at 1 goes behind the rounds of the other, imported rounds are not taken twice', () => {
  const at = (d) => `2026-12-${d}T10:00:00Z`
  const a = mergeLedgers(led('a', [imported(1), imported(2), real(3, 3, false, at(24))]), led('a', [real(1, 4.7, true, at(26))]))
  assert.deepEqual(a.rounds.map((r) => [r.n, r.score]), [[1, null], [2, null], [3, 3], [4, 4.7]])
  const b = mergeLedgers(led('a', [real(1, 3, false, at(23)), real(2, 4.6, true, at(25))]), led('a', [imported(1), real(2, 4.7, true, at(26))]))
  assert.deepEqual(b.rounds.map((r) => [r.n, r.score]), [[1, 3], [2, 4.6], [3, 4.7]])
})

test('a director or card follows its round to the new number, the newer one counts', () => {
  const card = { ref: 'cmsg_2', round: 1, at: '2026-12-27T01:00:00Z' }
  assert.equal(mergeLedgers(led('a', [OLD]), led('a', [NEW], { card })).card.round, 2)
  assert.equal(mergeLedgers(led('a', [OLD], { card: { ...card, ref: 'cmsg_1', at: '2026-12-24T20:00:00Z' } }), led('a', [NEW], { card })).card.ref, 'cmsg_2')
})

test('mergeLedgers: director, card and waive survive from either side, important is either', () => {
  const dir = { model: 'fable', plan: 'p', round: 3, at: 'x' }
  const m = mergeLedgers(led('a', [real(1, 3, false)]), led('a', [real(1, 3, false), real(2, 3, false)], { director: dir, important: true, waived: { ref: 'c' } }))
  assert.deepEqual(m.director, dir); assert.equal(m.important, true); assert.deepEqual(m.waived, { ref: 'c' })
})

test('mergeFolders: laptop case, two folders, the higher round per asset, a backup of what is overwritten, a dry run writes nothing', () => {
  const root = mkdtempSync(join(tmpdir(), 'gate-merge-')), home = join(root, 'home'), other = join(root, 'other')
  put(home, 'o_r_152.json', led('o/r#152', [real(1, 3, false), real(2, 4.8, true), real(3, 4.7, true), real(4, 4.7, true)]))
  put(home, 'o_r_300.json', led('o/r#300', [real(1, 4.6, true)]))
  put(other, 'o_r_152.json', led('o/r#152', [imported(1), imported(2), imported(3), imported(4), real(5, 4.7, true)]))
  put(other, 'o_r_252.json', led('o/r#252', [real(1, 3, false), real(2, 4.6, true)]))
  const before = readdirSync(home).sort()
  assert.deepEqual(mergeFolders(other, home, { dry: true }).map((l) => l.split(':')[0]).sort(), ['o_r_152.json', 'o_r_252.json'])
  assert.deepEqual(readdirSync(home).sort(), before, 'dry run: nothing written')
  mergeFolders(other, home, { now: new Date('2026-12-26T20:00:00Z') })
  assert.deepEqual(get(home, 'o_r_152.json').rounds.map((r) => [r.n, r.score]), [[1, 3], [2, 4.8], [3, 4.7], [4, 4.7], [5, 4.7]])
  assert.equal(get(home, 'o_r_252.json').rounds.length, 2, 'an asset only in the other folder is carried over')
  assert.equal(get(home, 'o_r_300.json').rounds.length, 1, 'an asset only here stays')
  const bak = readdirSync(home).find((n) => n.startsWith('merge-backup-'))
  assert.ok(bak && existsSync(join(home, bak, 'o_r_152.json')), 'the overwritten file is saved first')
  assert.deepEqual(get(join(home, bak), 'o_r_152.json').rounds.length, 4, 'the backup holds the old ledger')
  assert.equal(otherLedgerNote({ CLAUDE_SETUP_HOME: root }, 'win32', other), null, 'the warning ends with the carry')
  const done = readdirSync(other).find((n) => n.startsWith('carried-'))
  assert.deepEqual(readdirSync(join(other, done)).sort(), ['o_r_152.json', 'o_r_252.json'], 'the carried files are kept')
  assert.deepEqual(mergeFolders(other, home), [], 'a second run finds nothing')
  assert.ok(mergeFolders(join(other, done), home, { dry: true }).every((l) => /unchanged/.test(l)), 'the same ledgers again change nothing')
})

test('mergeFolders refuses the same folder', () => {
  const d = mkdtempSync(join(tmpdir(), 'gate-merge-'))
  assert.throws(() => mergeFolders(d, d), /same folder/)
})

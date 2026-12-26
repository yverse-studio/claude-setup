// Carrying the rounds of a second ledger folder over (#1056): the higher round per asset wins, real rounds beat imported ones, nothing is lost.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { mergeFolders, mergeLedgers } from './gate-ledger-carry.mjs'

const real = (n, score, pass) => ({ n, score, pass, at: '2026-12-25T10:00:00Z' })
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
  assert.ok(mergeFolders(other, home).every((l) => /unchanged/.test(l)), 'a second run changes nothing')
})

test('mergeFolders refuses the same folder', () => {
  const d = mkdtempSync(join(tmpdir(), 'gate-merge-'))
  assert.throws(() => mergeFolders(d, d), /same folder/)
})

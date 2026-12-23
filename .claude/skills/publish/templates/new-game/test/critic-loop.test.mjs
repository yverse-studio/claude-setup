// The rules of critic-loop.mjs: the cap, the fixed spot, one note per round, the brief for a fresh critic.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MAX_ROUNDS, briefText, mayStart, nextLedger } from '../scripts/critic-loop.mjs'

const play = (n) => { let l = { fixed: null, rounds: [], done: false }; for (let i = 1; i <= n; i++) l = nextLedger(l, { n: i, spots: ['market', 'gate'], measured: 'ok', worst: 'w', fix: `f${i}` }); return l }

test('the first round fixes the spot; every later round replays it first', () => {
  const l = nextLedger({ fixed: null, rounds: [], done: false }, { n: 1, spots: ['market'], measured: 'ok', worst: 'w' })
  assert.equal(l.fixed, 'market')
  assert.equal(mayStart(l, ['market', 'airport']).ok, true)
  assert.match(mayStart(l, ['airport']).says, /fixed spot is "market"/)
})
test('eight rounds are the cap and the ninth is refused', () => {
  assert.equal(MAX_ROUNDS, 8)
  assert.equal(mayStart(play(7), ['market']).ok, true)
  assert.match(mayStart(play(8), ['market']).says, /round 9 refused/)
})
test('a round waits for the critic note of the one before, and a done loop is closed', () => {
  const open = nextLedger({ fixed: null, rounds: [], done: false }, { n: 1, spots: ['market'], measured: 'ok' })
  assert.match(mayStart(open, ['market']).says, /no critic note/)
  assert.match(mayStart({ ...play(2), done: true }, ['market']).says, /ended as done/)
  assert.match(mayStart({ fixed: null, rounds: [], done: false }, []).says, /--spot/)
})
test('the brief makes the critic look at the reference first, asks for one gap and lists the fixes so far', () => {
  const b = briefText({ n: 3, spots: ['market', 'gate'], ref: { strip: 'r3/reference.jpg' }, sheets: ['r3/market/people.jpg'], measured: 'market: green', ledger: play(2) })
  assert.match(b, /Control first/); assert.match(b, /ONE worst gap/); assert.match(b, /not gate rounds/); assert.match(b, /round 2: f2/)
  assert.match(briefText({ n: 1, spots: ['market'], ref: null, sheets: [], measured: 'x', ledger: play(0) }), /No reference was given/)
})
test('the script runs as a command (a main guard that never matches prints nothing, as it did on Windows)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'critic-')), script = join(import.meta.dirname, '../scripts/critic-loop.mjs')
  assert.match(execFileSync('node', [script, 'status', '--dir', dir], { encoding: 'utf8' }), /critic-loop: 0 of 8 rounds, fixed spot not set/)
})

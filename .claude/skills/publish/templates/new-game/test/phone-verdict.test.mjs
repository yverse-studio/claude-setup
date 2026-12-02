// Run: node --test test/phone-verdict.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { phoneProblems, loadMB, distinctColours, moved } from '../scripts/phone-verdict.mjs'

const OK = { webgl: true, firstFrame: true, walked: true, fps: 30, firstLoadMB: 12, unread: 0, errors: [] }

test('a booting game inside the budget and above the fps floor has no problem', () => {
  assert.deepEqual(phoneProblems(OK), [])
})
test('no WebGL, no first frame and a console error each fail', () => {
  assert.match(phoneProblems({ ...OK, webgl: false }).join('\n'), /WebGL/)
  assert.match(phoneProblems({ ...OK, firstFrame: false }).join('\n'), /first frame/)
  assert.match(phoneProblems({ ...OK, errors: ['boom'] }).join('\n'), /console error: boom/)
})
test('fps under the floor fails; a missing measurement fails too', () => {
  assert.match(phoneProblems({ ...OK, fps: 12 }).join('\n'), /12 fps.*floor is 20/)
  assert.match(phoneProblems({ ...OK, fps: undefined }).join('\n'), /fps/)
})
test('a first load over 20 MB fails unless a streaming plan says what loads later', () => {
  assert.match(phoneProblems({ ...OK, firstLoadMB: 44 }).join('\n'), /44 MB is over 20 MB/)
  assert.deepEqual(phoneProblems({ ...OK, firstLoadMB: 44 }, { streaming: 'chapter 2 textures after first play' }), [])
  assert.match(phoneProblems({ ...OK, firstLoadMB: 44 }, { streaming: '  ' }).join('\n'), /44 MB/)
  assert.match(phoneProblems({ ...OK, firstLoadMB: undefined }).join('\n'), /first load/, 'no measurement is not a pass')
  assert.deepEqual(phoneProblems({ ...OK, firstLoadMB: 20 }), [], 'exactly the budget passes')
})
test('the first-load sum counts every finished request and never turns an unreadable size into 0 MB', () => {
  assert.deepEqual(loadMB(Array(44).fill(1e6)), { mb: 44, unread: 0 })
  assert.deepEqual(loadMB([30e6]), { mb: 30, unread: 0 }, 'one big file')
  assert.deepEqual(loadMB([5e6, NaN, undefined]), { mb: 5, unread: 2 })
  assert.match(phoneProblems({ ...OK, unread: 2 }).join('\n'), /2 response sizes could not be read/)
})
test('a run in which nothing moved is no walking fps', () => {
  assert.match(phoneProblems({ ...OK, walked: false }).join('\n'), /nothing moved while walking/)
  assert.deepEqual(phoneProblems({ ...OK, walked: undefined }), [], 'an unknown walk is not blamed here; the boot catch reports a failed run')
})
test('negative sizes (cache hit, service worker) are unread, never subtracted', () => {
  assert.deepEqual(loadMB([5e6, -129, -110]), { mb: 5, unread: 2 })
})
test('a frame needs more than one colour; walking needs the player to move', () => {
  assert.equal(distinctColours(Array(576).fill('0,0,0,255')), 1, 'a cleared canvas is flat')
  assert.equal(distinctColours(Array.from({ length: 576 }, (_, i) => (i === 12 * 24 + 12 ? '9,9,12,255' : '0,0,0,255'))), 2, 'a dim triangle on near-black is a frame')
  const text = (x, t) => JSON.stringify({ mode: 'playing', timeLeft: t, player: { x, z: 0 } })
  assert.equal(moved(text(0, 30), text(4, 20)), true)
  assert.equal(moved(text(0, 30), text(0, 20)), false, 'a ticking clock is not walking')
  assert.equal(moved(undefined, text(0, 20)), false)
  assert.equal(moved('a', 'b'), true, 'a text without a player field compares as a whole')
})
test('#855: a coloured edge (border, rounded corner) does not make a blank canvas a frame', () => {
  const ring = Array.from({ length: 576 }, (_, i) => { const r = Math.floor(i / 24), c = i % 24; return r < 2 || c < 2 || r > 21 || c > 21 ? `${r},${c},9,255` : '0,0,0,255' })
  assert.equal(distinctColours(ring), 1, 'a blank middle inside a coloured edge is still blank')
  const drawn = ring.map((v, i) => (i === 10 * 24 + 10 ? '200,10,10,255' : v))
  assert.equal(distinctColours(drawn), 2, 'a mark in the middle is a frame')
})
test('#855: a canvas that could not be pinned says so instead of "no first frame drawn"', () => {
  assert.match(phoneProblems({ ...OK, firstFrame: false, covered: false }).join('\n'), /could not be pinned/)
  assert.match(phoneProblems({ ...OK, firstFrame: false }).join('\n'), /no first frame drawn/)
})

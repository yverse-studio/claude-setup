// Each rule of people-verdict.mjs against a made-up person: one who is fine, and one per fault.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crowdFault, personFaults } from '../scripts/people-verdict.mjs'

// a person walks along x at `speed`; his feet hold the ground for half a cycle each and the knee bends 60 degrees, unless told otherwise
const person = ({ n = 100, speed = 0, low = 0, ground = 0, knee = 60, slide = 0, gaze = 0, talks = false, wallAt = -1, jumpAt = -1 } = {}) => ({
  frames: Array.from({ length: n }, (_, i) => {
    const t = i * 0.05, x = speed * t, cycle = Math.floor(t / 0.5), planted = cycle % 2
    const foot = (k) => [planted === k ? speed * cycle * 0.5 + slide * t : x, planted === k ? low : low + 0.1, 0]
    return { t, x, z: 0, d: 3, seen: true, low, ground, feet: [foot(0), foot(1)], knee: [knee * Math.abs(Math.sin(t * 6)), knee * Math.abs(Math.cos(t * 6))], gaze: typeof gaze === 'function' ? gaze(t) : gaze, talks, ...(i === wallAt && { wall: 'shop front' }), ...(i === jumpAt && { jump: 4 }) }
  }),
})
const kinds = (p) => personFaults(person(p)).map((f) => f.fault)

test('a person who is fine has no fault, standing or walking', () => { assert.deepEqual(kinds(), []); assert.deepEqual(kinds({ speed: 1.2 }), []) })
test('feet are judged against the ground, not against themselves', () => {
  assert.deepEqual(kinds({ low: -0.146 }), ['feet'])
  assert.deepEqual(kinds({ low: 0, ground: 0.15 }), ['feet'], 'a pavement laid over his feet')
  assert.deepEqual(kinds({ low: 0.09 }), ['feet'], 'floating')
  assert.deepEqual(kinds({ low: -0.01 }), [])
  assert.deepEqual(kinds({ ground: null }), [], 'no ground found is no fault')
})
test('who speaks looks at you, after a second to turn round, and may glance away', () => {
  assert.deepEqual(kinds({ talks: true, gaze: 90 }), ['gaze'])
  assert.deepEqual(kinds({ gaze: 90 }), [], 'silent people look where they like')
  assert.deepEqual(kinds({ talks: true, gaze: (t) => (t < 0.9 ? 150 : 5) }), [])
  assert.deepEqual(kinds({ talks: true, gaze: (t) => (t > 2 && t < 2.3 ? 90 : 5) }), [], 'a glance')
  assert.deepEqual(kinds({ talks: true, gaze: (t) => (t > 2 && t < 3 ? 90 : 5) }), ['gaze'], 'a second away, however well he looks the rest of the time')
})
test('a walk bends the knee and holds the planted foot', () => {
  assert.deepEqual(kinds({ speed: 1.2, knee: 16 }), ['gait'])
  assert.deepEqual(kinds({ speed: 1.2, slide: 0.6 }), ['gait'])
  assert.deepEqual(kinds({ knee: 5 }), [], 'he stands')
})
test('a wall in his way is a fault', () => assert.deepEqual(kinds({ speed: 1.2, wallAt: 40 }), ['wall']))
test('a crowd of statues is a fault, a few people at rest are not', () => {
  const crowd = (changes) => crowdFault(changes.map((change, id) => ({ id, change, walked: false })))
  assert.equal(crowd([0.03, 0.05, 0.02, 0.3]).fault.fault, 'frozen')
  assert.equal(crowd([0.03, 0.2, 0.2, 0.3]).fault, null)
  assert.equal(crowd([0.03, 0.03]).fault, null, 'too few people to call a crowd')
  assert.equal(crowdFault([{ id: 1, change: 0.01, walked: true }, ...[0.2, 0.2, 0.2].map((change, id) => ({ id, change }))]).share, 0, 'who walks is no statue')
})

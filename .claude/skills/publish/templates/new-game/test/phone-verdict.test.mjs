// Run: node --test test/phone-verdict.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { phoneProblems } from '../scripts/phone-verdict.mjs'

const OK = { webgl: true, firstFrame: true, fps: 30, firstLoadMB: 12, errors: [] }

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

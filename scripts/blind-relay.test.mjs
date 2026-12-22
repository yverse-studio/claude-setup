// #966: a cloud thread's hook gets no transcript_path, so a relay's origin cannot be proven. A coordinator relay in the harness's lead-in form then
// stamps a thread that holds no stamp (a Reviewer can post a verdict); a bare relay, a held stamp or a relay without a Role line changes nothing.
// Run: node --test scripts/blind-relay.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sweepGuardLogs } from './guardlog-sweep.mjs'
sweepGuardLogs()

const root = join(fileURLToPath(import.meta.url), '..', '..')
let n = 0
const prompt = (session, p) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ cwd: root, session_id: session, prompt: p }), encoding: 'utf8' })
const stampOf = (s) => { const f = join(tmpdir(), `claude-setup-role-${s.replace(/\W/g, '')}`); return existsSync(f) ? readFileSync(f, 'utf8').trim() : null }
const lead = 'A message from this project’s coordinator session — a Claude session working for the members of this project.'
const relay = (body) => `<system-reminder>\n${lead}\n<coordinator-relay>\n<relay from="coordinator" session="s1" current-time="2026-12-22T09:26:14Z">\n  <note>\n${body}\n  </note>\n</relay>\n</coordinator-relay>\n</system-reminder>`
const bare = (body) => `<relay from="coordinator" session="s1"><note>${body}</note></relay>`
const id = () => `blind${process.pid}x${++n}`
const clean = (s) => rmSync(join(tmpdir(), `claude-setup-role-${s.replace(/\W/g, '')}`), { force: true })

test('a coordinator relay with a Role line stamps an unstamped thread when the hook has no transcript', () => {
  const s = id(); clean(s)
  prompt(s, relay('Role: Reviewer · Kit: game · Size: S\nItem: gate PR 1'))
  assert.equal(stampOf(s), 'Reviewer')
})
test('a held stamp is never changed', () => {
  const s = id(); clean(s)
  prompt(s, relay('Role: Programmer · Kit: setup · Size: S'))
  prompt(s, relay('Role: Reviewer · Kit: game · Size: S'))
  assert.equal(stampOf(s), 'Programmer')
})
test('a bare relay and a relay without a Role line stamp nothing', () => {
  for (const p of [bare('Role: Reviewer · Kit: game · Size: S'), relay('FYI the weather is fine')]) {
    const s = id(); clean(s)
    prompt(s, p)
    assert.ok(!stampOf(s), p.slice(0, 40))
  }
})
test('a routine relay never locks an unstamped thread', () => {
  const s = id(); clean(s)
  assert.doesNotMatch(prompt(s, relay('Role: Reviewer · Kit: game · Size: S')).stdout, /Brief check/)
})

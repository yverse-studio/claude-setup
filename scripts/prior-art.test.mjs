// The prior-art list, the carried-over steps and the lock file, and the job runner refusing an expensive job without them.
// Run: node --test scripts/prior-art.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planProblems, lockProblems, expensiveJob, jobGateProblem } from './prior-art.mjs'

const PLAN = [
  '# Plan: walk loop',
  '## Prior art',
  'Searched: PROVEN.md, PIPELINE.md, FILES.md, gate/ for walk, loop, Gehen, Lauf',
  '- PROVEN.md:12 walk loop v3 (gate PASS 4.6) | reuse 1:1',
  '- gate/2026-11-02-run.md run cycle | not reused: a run, not a walk; different stride',
  '## Steps',
].join('\n')

test('a plan with a searched line and judged rows passes', () => {
  assert.deepEqual(planProblems(PLAN), [])
})
test('a plan without the Prior art section is not a plan', () => {
  assert.match(planProblems('# Plan\n## Steps\n1. build it').join('\n'), /no `## Prior art` section/)
})
test('the Searched line must name files and keywords', () => {
  assert.match(planProblems(PLAN.replace(/^Searched:.*$/m, '')).join('\n'), /Searched:/)
  assert.match(planProblems(PLAN.replace(/^Searched:.*$/m, 'Searched: <files> for <keywords>')).join('\n'), /Searched:/)
  assert.match(planProblems(PLAN.replace(/ for walk.*$/m, '')).join('\n'), /Searched:/, 'files without keywords')
})
test('every hit row says reuse 1:1 or not reused with a why', () => {
  assert.match(planProblems(PLAN.replace('| reuse 1:1', '| maybe')).join('\n'), /PROVEN\.md:12.*reuse 1:1/)
  assert.match(planProblems(PLAN.replace('not reused: a run, not a walk; different stride', 'not reused:')).join('\n'), /why/)
  assert.match(planProblems(PLAN.replace('- PROVEN.md:12 walk loop v3 (gate PASS 4.6) | reuse 1:1', '- | reuse 1:1')).join('\n'), /names no source/)
})
test('no hit at all is one "none found" row under a real Searched line', () => {
  const none = PLAN.replace(/^- .*\n?/gm, '') + '\n- none found'
  assert.deepEqual(planProblems(none.replace('## Steps\n', '')), [])
  assert.match(planProblems(PLAN.replace(/^- .*\n?/gm, '')).join('\n'), /no rows/)
})
test('a plan that replaces a recipe carries every old step over or says why it is dropped', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12 walk loop v3\n## Carried over\n- 1. key poses from the ref | kept\n- 2. bake at 24 fps | dropped: the new engine bakes itself\n`
  assert.deepEqual(planProblems(rep), [])
  assert.match(planProblems(`${PLAN}\nReplaces: PROVEN.md:12`).join('\n'), /Carried over/)
  assert.match(planProblems(rep.replace('| kept', '| later')).join('\n'), /kept.*dropped/)
  assert.match(planProblems(rep.replace('dropped: the new engine bakes itself', 'dropped:')).join('\n'), /why/)
})

const dir = mkdtempSync(join(tmpdir(), 'prior-art-'))
writeFileSync(join(dir, 'ref.png'), 'x'); writeFileSync(join(dir, 'side.png'), 'x')
const LOCK = 'Lock: PASS\nReference: ref.png\nSheet: side.png\nGate: https://github.com/o/r/pull/1#issuecomment-2\n'

test('a lock passes with PASS, an existing reference and side-by-side sheet, and a gate verdict', () => {
  assert.deepEqual(lockProblems(LOCK, { base: dir }), [])
})
test('a lock without PASS, with a missing picture or without a verdict fails', () => {
  assert.match(lockProblems(LOCK.replace('PASS', 'FAIL'), { base: dir }).join('\n'), /Lock: PASS/)
  assert.match(lockProblems(LOCK.replace('side.png', 'gone.png'), { base: dir }).join('\n'), /Sheet: .*gone\.png.*not found/)
  assert.match(lockProblems(LOCK.replace(/^Reference:.*$/m, ''), { base: dir }).join('\n'), /Reference:/)
  assert.match(lockProblems(LOCK.replace(/^Gate:.*$/m, 'Gate: <link>'), { base: dir }).join('\n'), /Gate:/)
})

test('expensive: every Blender job and any job marked --expensive, unless --cheap names why', () => {
  assert.equal(expensiveJob(['blender.exe', '-b', 'x.blend', '-a'], {}), true)
  assert.equal(expensiveJob(['node', 'sim.mjs'], {}), false)
  assert.equal(expensiveJob(['node', 'sim.mjs'], { expensive: true }), true)
  assert.equal(expensiveJob(['blender.exe', '-b'], { cheap: 'check strip 960x540, 6 frames' }), false)
})
test('the runner check names every missing piece and reads the files', () => {
  const plan = join(dir, 'PLAN.md'), lock = join(dir, 'LOCK.md')
  writeFileSync(plan, PLAN); writeFileSync(lock, LOCK)
  const blend = ['blender.exe', '-b', 'x.blend', '-a']
  assert.match(jobGateProblem(blend, {}), /--plan.*--lock.*--cheap/s)
  assert.match(jobGateProblem(blend, { plan }), /--lock/)
  assert.equal(jobGateProblem(blend, { plan, lock }), null)
  assert.match(jobGateProblem(blend, { plan: join(dir, 'nope.md'), lock }), /nope\.md.*not found/)
  writeFileSync(join(dir, 'BAD.md'), '# Plan\n')
  assert.match(jobGateProblem(blend, { plan: join(dir, 'BAD.md'), lock }), /Prior art/)
  assert.equal(jobGateProblem(['node', '-e', '0'], {}), null, 'a cheap non-Blender job needs nothing')
})

const cli = fileURLToPath(new URL('./prior-art.mjs', import.meta.url))
test('CLI: plan and lock print OK or the problems', () => {
  mkdirSync(join(dir, 'cli'), { recursive: true })
  writeFileSync(join(dir, 'cli', 'PLAN.md'), PLAN)
  const ok = spawnSync('node', [cli, 'plan', join(dir, 'cli', 'PLAN.md')], { encoding: 'utf8' })
  assert.equal(ok.status, 0); assert.match(ok.stdout, /^PRIOR-ART OK/)
  const bad = spawnSync('node', [cli, 'lock', join(dir, 'cli', 'PLAN.md')], { encoding: 'utf8' })
  assert.equal(bad.status, 1); assert.match(bad.stdout, /^PRIOR-ART RED/)
})

const job = fileURLToPath(new URL('./laptop-job.mjs', import.meta.url))
const runJob = (flags, ...cmd) => spawnSync('node', [job, '--no-gpu', '--ram-gb', '0', ...flags, '--', ...cmd], { encoding: 'utf8', env: { ...process.env, LAPTOP_JOB_LOG: process.platform === 'win32' ? 'NUL' : '/dev/null' } })
test('laptop-job refuses an expensive job with no plan or lock before it starts anything', () => {
  const r = runJob(['--expensive'], 'node', '-e', 'console.log("ran")')
  assert.equal(r.status, 2)
  assert.match(r.stdout.trim().split('\n').at(-1), /^JOB BLOCKED job: .*--plan/)
  assert.doesNotMatch(r.stdout, /ran/)
})
test('laptop-job runs an expensive job with a green plan and lock, and a --cheap job with its reason on the record', () => {
  const ok = runJob(['--expensive', '--plan', join(dir, 'PLAN.md'), '--lock', join(dir, 'LOCK.md')], 'node', '-e', 'console.log(1)')
  assert.equal(ok.status, 0, ok.stdout)
  const cheap = runJob(['--expensive', '--cheap', 'one test frame'], 'node', '-e', 'console.log(1)')
  assert.equal(cheap.status, 0)
  assert.match(cheap.stdout, /^CHEAP job: one test frame/m)
})

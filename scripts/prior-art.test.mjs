// The prior-art list, the carried-over steps and the lock file, and the job runner refusing an expensive job without them.
// Run: node --test scripts/prior-art.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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
test('rows are bullets; a non-bullet line or a table row in the list is named, not skipped', () => {
  assert.match(planProblems(PLAN.replace('- PROVEN.md:12', 'PROVEN.md:12')).join('\n'), /PROVEN\.md:12.*not a `- ` bullet/)
  assert.match(planProblems(PLAN.replace(/^- (.*)$/gm, '| $1 |')).join('\n'), /not a `- ` bullet/)
})
test('none found stands alone; a ### heading ends the list; an angle bracket in a real why is fine', () => {
  assert.match(planProblems(`${PLAN}\n- none found`.replace('## Steps\n', '')).join('\n'), /stands alone/)
  assert.deepEqual(planProblems(PLAN.replace('## Steps', '### Steps\n- build it')), [])
  assert.deepEqual(planProblems(PLAN.replace('a run, not a walk; different stride', 'stride <2 m, needs >1 m here')), [])
  assert.match(planProblems(PLAN.replace('a run, not a walk; different stride', '<why>')).join('\n'), /without a why/)
})
test('a plan that replaces a recipe carries every old step over or says why it is dropped', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12 walk loop v3\n## Carried over\n- 1. key poses from the ref | kept\n- 2. bake at 24 fps | dropped: the new engine bakes itself\n`
  assert.deepEqual(planProblems(rep), [])
  assert.match(planProblems(`${PLAN}\nReplaces: PROVEN.md:12`).join('\n'), /Carried over/)
  assert.match(planProblems(`${PLAN}\n**Replaces:** PROVEN.md:12`).join('\n'), /Carried over/, 'bold does not switch it off')
  assert.deepEqual(planProblems(`${PLAN}\nReplaces: none`), [], 'Replaces: none needs no section')
  assert.match(planProblems(rep.replace('| kept', '| later')).join('\n'), /kept.*dropped/)
  assert.match(planProblems(rep.replace('dropped: the new engine bakes itself', 'dropped:')).join('\n'), /why/)
})

const dir = mkdtempSync(join(tmpdir(), 'prior-art-'))
writeFileSync(join(dir, 'ref.png'), 'x'); writeFileSync(join(dir, 'side.png'), 'x')
const LOCK = 'Lock: PASS\nReference: ref.png\nSheet: side.png\nGate: https://github.com/o/r/pull/1#issuecomment-2\nInputs: none, a check strip of one pose only\n'

test('a lock passes with PASS, an existing reference and side-by-side sheet, and a gate verdict', () => {
  assert.deepEqual(lockProblems(LOCK, { base: dir }), [])
})
test('a lock without PASS, with a missing picture or without a verdict fails', () => {
  assert.match(lockProblems(LOCK.replace('PASS', 'FAIL'), { base: dir }).join('\n'), /Lock: PASS/)
  assert.match(lockProblems(LOCK.replace('side.png', 'gone.png'), { base: dir }).join('\n'), /Sheet: .*gone\.png.*not found/)
  assert.match(lockProblems(LOCK.replace(/^Reference:.*$/m, ''), { base: dir }).join('\n'), /Reference:/)
  assert.match(lockProblems(LOCK.replace(/^Gate:.*$/m, 'Gate: <link>'), { base: dir }).join('\n'), /Gate:/)
  assert.match(lockProblems(`${LOCK}Lock: FAIL\n`, { base: dir }).join('\n'), /Lock: FAIL/, 'a FAIL line anywhere wins')
  assert.deepEqual(lockProblems(LOCK.replace('ref.png', 'https://example.org/ref.png'), { base: dir }), [], 'a link is not looked up on disk')
  assert.match(lockProblems(LOCK.replace('side.png', 'ref.png'), { base: dir }).join('\n'), /same file/)
})

test('#827 F1: a dash or quoted Replaces line still demands the Carried over rows', () => {
  assert.match(planProblems(`${PLAN}\n- Replaces: PROVEN.md:12`).join('\n'), /Carried over/)
  assert.match(planProblems(`${PLAN}\n> Replaces: PROVEN.md:12`).join('\n'), /Carried over/)
})
test('#827 F2: carried-over lines that are not bullets or have no step are named', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. key poses | kept\n`
  assert.deepEqual(planProblems(rep), [])
  assert.match(planProblems(`${rep}2. bake at 24 fps | kept\n`).join('\n'), /bake at 24 fps.*not a `- ` bullet/)
  assert.match(planProblems(`${rep}- | kept\n`).join('\n'), /names no step/)
})
test('#827 F3: Replaces, a wrapped bullet and a bold Searched line sit fine under Prior art', () => {
  assert.deepEqual(planProblems(PLAN.replace('## Steps', 'Replaces: none\n## Steps')), [])
  assert.deepEqual(planProblems(PLAN.replace('| reuse 1:1', '|\n  reuse 1:1')), [], 'indented continuation joins the bullet')
  assert.deepEqual(planProblems(PLAN.replace('Searched:', '**Searched:**')), [])
  assert.match(planProblems(PLAN.replace(/^Searched:.*$/m, '**Searched:** <files> for <keywords>')).join('\n'), /Searched:/)
})
test('#827 F4: an angle bracket pair inside a real why is not a template slot', () => {
  assert.deepEqual(planProblems(PLAN.replace('a run, not a walk; different stride', 'stride <limit, needs >limit here')), [])
  assert.match(planProblems(PLAN.replace('a run, not a walk; different stride', '<the why>')).join('\n'), /without a why/)
})
test('#827 F5: lock holes: bold FAIL line, a folder as Reference, ./ref.png vs ref.png, Gate: none', () => {
  assert.match(lockProblems(`${LOCK}**Lock:** FAIL\n`, { base: dir }).join('\n'), /second `Lock:`/)
  assert.match(lockProblems(LOCK.replace('ref.png', '.'), { base: dir }).join('\n'), /Reference: \. not found/)
  assert.match(lockProblems(LOCK.replace('Sheet: side.png', 'Sheet: ./ref.png'), { base: dir }).join('\n'), /same file/)
  assert.match(lockProblems(LOCK.replace(/^Gate:.*$/m, 'Gate: none'), { base: dir }).join('\n'), /Gate:/)
  assert.deepEqual(lockProblems(LOCK.replace('Lock: PASS', '**Lock:** PASS'), { base: dir }), [])
})

test('#827 gate round 1: underscore paths, one-letter slots, wrapped steps, dashed second Lock', () => {
  mkdirSync(join(dir, '_out'), { recursive: true }); writeFileSync(join(dir, '_out', 'side.png'), 'x'); writeFileSync(join(dir, 'gone.png'), 'x')
  assert.deepEqual(lockProblems(LOCK.replace('Sheet: side.png', 'Sheet: _out/side.png'), { base: dir }), [], 'a leading underscore is part of the path')
  assert.match(lockProblems(LOCK.replace('ref.png', '_gone.png'), { base: dir }).join('\n'), /_gone\.png not found/)
  assert.deepEqual(lockProblems(LOCK.replace('Reference: ref.png', '**Reference:** ref.png'), { base: dir }), [])
  assert.match(lockProblems(`${LOCK}- Lock: FAIL\n`, { base: dir }).join('\n'), /second `Lock:`/)
  assert.match(lockProblems(`${LOCK}> Lock: FAIL\n`, { base: dir }).join('\n'), /second `Lock:`/)
  assert.match(planProblems(PLAN.replace('a run, not a walk; different stride', '<x>')).join('\n'), /without a why/)
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. poses | kept\n`
  assert.match(planProblems(`${rep}  2. bake | dropped:\n`).join('\n'), /bake.*not a `- ` bullet/, 'an indented step with its own verdict is not a wrap')
  assert.match(planProblems(`${rep}\n    3. sim | dropped\n`).join('\n'), /sim.*not a `- ` bullet/, 'a blank line ends the wrap')
  assert.deepEqual(planProblems(`${rep.replace('poses | kept', 'poses | dropped: the old\n  engine bakes itself')}`), [])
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
  const planPg = join(dir, 'PLAN-PG.md'); writeFileSync(planPg, `${PLAN}\nPre-gate: gate/bikini/PREGATE.md\n`)
  const green = () => ({ problems: [] })
  const blend = ['blender.exe', '-b', 'x.blend', '-a']
  assert.match(jobGateProblem(blend, {}), /--plan.*--lock.*--cheap/s)
  assert.match(jobGateProblem(blend, { plan: planPg }), /--lock/)
  assert.equal(jobGateProblem(blend, { plan: planPg, lock, root: dir }, { pregate: green }), null)
  assert.match(jobGateProblem(blend, { plan: join(dir, 'nope.md'), lock }), /nope\.md.*not found/)
  writeFileSync(join(dir, 'BAD.md'), '# Plan\n')
  assert.match(jobGateProblem(blend, { plan: join(dir, 'BAD.md'), lock }), /Prior art/)
  assert.equal(jobGateProblem(['node', '-e', '0'], {}), null, 'a cheap non-Blender job needs nothing')
  writeFileSync(join(dir, 'RED-LOCK.md'), LOCK.replace('PASS', 'FAIL'))
  assert.match(jobGateProblem(blend, { plan: planPg, lock: join(dir, 'RED-LOCK.md'), root: dir }, { pregate: green }), /RED-LOCK\.md is red: no `Lock: PASS`/)
  assert.match(jobGateProblem(blend, { plan: planPg, lock: join(dir, 'gone-LOCK.md'), root: dir }, { pregate: green }), /gone-LOCK\.md not found/)
  writeFileSync(join(dir, 'sub-LOCK.md'), LOCK.replace('ref.png', 'missing-ref.png'))
  assert.match(jobGateProblem(blend, { plan: planPg, lock: join(dir, 'sub-LOCK.md'), root: dir }, { pregate: green }), /Reference: missing-ref\.png not found/)
})

test('#871 G6.1: a green plan and lock without a Pre-gate: line is blocked and the line is named', () => {
  const plan = join(dir, 'PLAN.md'), lock = join(dir, 'LOCK.md')
  const r = jobGateProblem(['blender.exe', '-b'], { plan, lock, root: dir }, { pregate: () => { throw new Error('not reached') } })
  assert.match(r, /Pre-gate: <path>/)
  assert.match(r, /PREGATE-DOCS\.md/, 'the text says where the file and the list lie')
  writeFileSync(join(dir, 'PLAN-EMPTY.md'), `${PLAN}\nPre-gate: <path>\n`)
  assert.match(jobGateProblem(['blender.exe', '-b'], { plan: join(dir, 'PLAN-EMPTY.md'), lock, root: dir }, { pregate: () => ({ problems: [] }) }), /Pre-gate: <path>/, 'a template slot is no path')
})
test('#871 G6.2: a red pre-gate file blocks with its first problem, at stage plan, with the roots', () => {
  const plan = join(dir, 'PLAN-PG.md'), lock = join(dir, 'LOCK.md')
  const seen = []
  const red = (...a) => { seen.push(a); return { problems: ['rows: OR-01: no line', 'second'] } }
  const r = jobGateProblem(['blender.exe', '-b'], { plan, lock, root: dir }, { pregate: red })
  assert.match(r, /PREGATE\.md is red: rows: OR-01: no line/)
  assert.doesNotMatch(r, /second/)
  assert.equal(seen[0][1], 'plan')
  assert.deepEqual(seen[0][2], [resolve(dir)])
  assert.ok(seen[0][0].endsWith('PREGATE.md'))
})
test('#871 G6.2: a pre-gate file that does not exist is red with the real check, no root is its own refusal', () => {
  const plan = join(dir, 'PLAN-PG.md'), lock = join(dir, 'LOCK.md')
  assert.match(jobGateProblem(['blender.exe', '-b'], { plan, lock, root: dir }), /no such file/)
  const keep = process.env.CLAUDE_SETUP_PROJECT_FILES
  delete process.env.CLAUDE_SETUP_PROJECT_FILES
  try { assert.match(jobGateProblem(['blender.exe', '-b'], { plan, lock }, { pregate: () => ({ problems: [] }) }), /--root/) } finally { if (keep !== undefined) process.env.CLAUDE_SETUP_PROJECT_FILES = keep }
  process.env.CLAUDE_SETUP_PROJECT_FILES = dir
  try { assert.equal(jobGateProblem(['blender.exe', '-b'], { plan, lock }, { pregate: () => ({ problems: [] }) }), null, 'the env var is the root when --root is not given') } finally { if (keep === undefined) delete process.env.CLAUDE_SETUP_PROJECT_FILES; else process.env.CLAUDE_SETUP_PROJECT_FILES = keep }
})
test('#871 gate fix 1+2: the hand-in form `Pre-gate: plan <path>` and a cloud path under /mnt/project-files are read as the path under --root', () => {
  const lock = join(dir, 'LOCK.md')
  for (const [line, want] of [['plan gate/bikini/PREGATE.md', 'gate/bikini/PREGATE.md'], ['gate gate/bikini/PREGATE.md', 'gate/bikini/PREGATE.md'], ['/mnt/project-files/gate/bikini/PREGATE.md', 'gate/bikini/PREGATE.md'], ['plan /mnt/attach/project-files/gate/bikini/PREGATE.md', 'gate/bikini/PREGATE.md'], ['`plan gate/bikini/PREGATE.md`', 'gate/bikini/PREGATE.md']]) {
    writeFileSync(join(dir, 'PLAN-FORM.md'), `${PLAN}\nPre-gate: ${line}\n`)
    const seen = []
    const r = jobGateProblem(['blender.exe', '-b'], { plan: join(dir, 'PLAN-FORM.md'), lock, root: dir }, { pregate: (f) => { seen.push(f); return { problems: [] } } })
    assert.equal(r, null, line)
    assert.equal(seen[0], join(resolve(dir), want), line)
  }
})
test('#871 G6.4: --cheap needs no pre-gate file', () => {
  assert.equal(jobGateProblem(['blender.exe', '-b'], { cheap: 'check strip' }), null)
})
test('#871 G6.5: laptop-job takes --root and render-queue passes it on', async () => {
  const { parseArgs } = await import('./laptop-job.mjs')
  assert.equal(parseArgs(['--root', 'pf-folder', '--', 'x']).opt.root, 'pf-folder')
  const { jobArgs } = await import('./render-queue.mjs')
  const a = jobArgs({ name: 'n', cmd: ['blender.exe', '-b'], plan: 'P.md', lock: 'L.md', root: 'R', expensive: true })
  assert.deepEqual(a.slice(a.indexOf('--plan'), a.indexOf('--')), ['--plan', 'P.md', '--lock', 'L.md', '--root', 'R', '--expensive'])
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
test('laptop-job runs an expensive job with a green plan, lock and pre-gate file, and a --cheap job with its reason on the record', () => {
  const root = join(dir, 'pf')
  mkdirSync(join(root, 'docs'), { recursive: true }); mkdirSync(join(root, 'gate'), { recursive: true })
  writeFileSync(join(root, 'docs', 'recipe.md'), 'Passed recipe: the fitted shell route scored 4.9 on the bikini.\n')
  writeFileSync(join(root, 'gate', 'PREGATE.md'), ['# PREGATE: x', 'Type: garment', 'Docs: docs/recipe.md', '## Recipe', '| Source | Quote | Passed as | Use |', '|---|---|---|---|', '| docs/recipe.md | the fitted shell route scored 4.9 | bikini 4.9 | same |', '## Pitfalls', '| # | Source | Quote | Checked by | OK |', '|---|---|---|---|---|', ...[1, 2, 3, 4, 5].map((n) => `| ${n} | none, searched docs/recipe.md | | | |`)].join('\n'))
  writeFileSync(join(dir, 'PLAN-RUN.md'), `${PLAN}\nPre-gate: gate/PREGATE.md\n`)
  const flags = ['--expensive', '--plan', join(dir, 'PLAN-RUN.md'), '--lock', join(dir, 'LOCK.md')]
  const blocked = runJob(flags, 'node', '-e', 'console.log(1)')
  assert.equal(blocked.status, 2)
  assert.match(blocked.stdout, /JOB BLOCKED job: .*--root/)
  const ok = runJob([...flags, '--root', root], 'node', '-e', 'console.log(1)')
  assert.equal(ok.status, 0, ok.stdout)
  writeFileSync(join(root, 'gate', 'PREGATE.md'), 'Type: garment\n')
  const red = runJob([...flags, '--root', root], 'node', '-e', 'console.log(1)')
  assert.equal(red.status, 2)
  assert.match(red.stdout, /JOB BLOCKED job: pre-gate file gate\/PREGATE\.md is red/)
  const cheap = runJob(['--expensive', '--cheap', 'one test frame'], 'node', '-e', 'console.log(1)')
  assert.equal(cheap.status, 0)
  assert.match(cheap.stdout, /^CHEAP job: one test frame/m)
})
test('render-queue passes plan, lock, cheap and expensive from the job JSON to laptop-job', async () => {
  const { jobArgs } = await import('./render-queue.mjs')
  const a = jobArgs({ name: 'n', cmd: ['blender.exe', '-b'], plan: 'P.md', lock: 'L.md', expensive: true })
  assert.deepEqual(a.slice(a.indexOf('--plan'), a.indexOf('--')), ['--plan', 'P.md', '--lock', 'L.md', '--expensive'])
  assert.deepEqual(jobArgs({ name: 'n', cmd: ['x'], cheap: 'strip' }).slice(-4), ['--cheap', 'strip', '--', 'x'])
})

test('#853: an indented hit with its own verdict under Prior art is its own line, not a wrap of the row above', () => {
  const two = PLAN.replace('| reuse 1:1', '| reuse 1:1\n  PIPE.md:3 bake | not reused:')
  assert.match(planProblems(two).join('\n'), /PIPE\.md:3 bake.*not a `- ` bullet/)
  assert.match(planProblems(PLAN.replace('| reuse 1:1', '| reuse 1:1\n  PIPE.md:3 bake | reuse 1:1')).join('\n'), /PIPE\.md:3 bake.*not a `- ` bullet/)
})
test('#853: a pipe inside a wrapped why stays part of the why, in Prior art and in Carried over', () => {
  assert.deepEqual(planProblems(PLAN.replace('different stride', 'different stride\n  (feet | hips) differ')), [])
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. key poses | kept\n- 2. bake at 24 fps | dropped: the new engine\n  bakes itself (cache | disk)\n`
  assert.deepEqual(planProblems(rep), [])
  assert.match(planProblems(`${rep}  3. hold | kept\n`).join('\n'), /3\. hold.*not a `- ` bullet/, 'a second step with its own verdict is still its own line')
})
test('#853: `<why >` with a space is still a template slot', () => {
  assert.match(planProblems(PLAN.replace('a run, not a walk; different stride', '<why >')).join('\n'), /without a why/)
  assert.match(planProblems(PLAN.replace('a run, not a walk; different stride', '<the why >')).join('\n'), /without a why/)
  assert.deepEqual(planProblems(PLAN.replace('a run, not a walk; different stride', 'needs <limit, x >limit here')), [])
})
test('#853: a carried-over step that starts with Replaces: and has a verdict is judged, not dropped', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- Replaces: the old bake | kept\n- Replaces: the old key set | dropped:\n`
  assert.match(planProblems(rep).join('\n'), /Replaces: the old key set.*without a why/)
  assert.deepEqual(planProblems(`${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- Replaces: PROVEN.md:12\n- 1. key poses | kept\n`), [], 'a bare header line is no step')
})
test('#853: CRLF files and a bold Lock: PASS line pass', () => {
  assert.deepEqual(planProblems(PLAN.replace(/\n/g, '\r\n')), [])
  assert.deepEqual(lockProblems(LOCK.replace('Lock: PASS', '**Lock: PASS**'), { base: dir }), [])
  assert.deepEqual(lockProblems(LOCK.replace(/\n/g, '\r\n'), { base: dir }), [])
})
test('#853 gate round 1: no verdict spelling or row above lets an indented step or hit slip into the row above', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. key poses | kept\n`
  assert.match(planProblems(`${rep}  2. bake | dropped\n`).join('\n'), /2\. bake.*not a `- ` bullet/, 'dropped without colon')
  assert.match(planProblems(`${rep}  2. bake | keep\n`).join('\n'), /2\. bake.*not a `- ` bullet/, 'mistyped verdict')
  assert.match(planProblems(`${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. key poses\n  2. bake at 24 fps | kept\n`).join('\n'), /bake at 24 fps.*not a `- ` bullet/, 'step 1 has no verdict of its own')
  const none = PLAN.replace(/^- .*\n?/gm, '').replace('## Steps', '- none found\n  PIPE.md:3 bake | not reused:\n## Steps')
  assert.match(planProblems(none).join('\n'), /PIPE\.md:3 bake.*not a `- ` bullet/, 'a hit under none found')
})
test('#853 gate round 1: a verdict word of the other list or a bracket pair in a why stays text', () => {
  assert.deepEqual(planProblems(PLAN.replace('different stride', 'different stride\n  (old | kept) variants differ')), [])
  assert.deepEqual(planProblems(PLAN.replace('a run, not a walk; different stride', 'needs <limit >limit here')), [])
  assert.deepEqual(planProblems(PLAN.replace('a run, not a walk; different stride', 'stride a <b > c holds')), [])
})
test('#853 gate round 2: any indented line with its own pipe is its own line, whatever the verdict spells', () => {
  const rep = `${PLAN}\nReplaces: PROVEN.md:12\n## Carried over\n- 1. key poses | kept\n`
  for (const v of ['later', 'drops', 'removed: not needed now', 'skipped', '?', '<kept or dropped>', '**dropped:**', '_kept_'])
    assert.match(planProblems(`${rep}  2. bake | ${v}\n`).join('\n'), /2\. bake.*not a `- ` bullet/, `carried over: ${v}`)
  for (const v of ['maybe', 'reused', 'not reuse:', 'no', '**not reused:**', 'not  reused:'])
    assert.match(planProblems(PLAN.replace('| reuse 1:1', `| reuse 1:1\n  PIPE.md:3 bake | ${v}`)).join('\n'), /PIPE\.md:3 bake.*not a `- ` bullet/, `prior art: ${v}`)
  assert.match(planProblems(PLAN.replace(/^- .*\n?/gm, '').replace('## Steps', '- none found\n  PIPE.md:3 bake | maybe\n## Steps')).join('\n'), /PIPE\.md:3 bake/)
  assert.deepEqual(planProblems(PLAN.replace('different stride', 'different stride\n  (old | kept) and `a | b` and [x | y] differ')), [], 'a pipe inside brackets or backticks is text')
})

// #910 G5.2: the lock names its inputs (`Inputs: <plan>` or `Inputs: none, <why>`); a stale input blocks the job by name.
const inputsSetup = () => {
  const d = mkdtempSync(join(tmpdir(), 'lock-inputs-'))
  mkdirSync(join(d, 'lib', 'clothes', 'CL_top'), { recursive: true })
  writeFileSync(join(d, 'body.blend'), 'body v2')
  const sha = createHash('sha256').update('body v2').digest('hex').slice(0, 12)
  writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), `Base: BT_female body.blend ${sha}\n`)
  writeFileSync(join(d, 'PLAN.md'), `${PLAN}\nPre-gate: PREGATE.md\n## Inputs\n| Input | Base it must sit on |\n|---|---|\n| lib/clothes/CL_top | BT_female |\n`)
  writeFileSync(join(d, 'ref.png'), 'r'); writeFileSync(join(d, 'side.png'), 's')
  mkdirSync(join(d, 'plans'))
  writeFileSync(join(d, 'plans', 'PLAN.md'), readFileSync(join(d, 'PLAN.md'), 'utf8'))
  writeFileSync(join(d, 'LOCK.md'), LOCK.replace('Inputs: none, a check strip of one pose only\n', 'Inputs: PLAN.md\n'))
  writeFileSync(join(d, 'SUB-LOCK.md'), LOCK.replace('Inputs: none, a check strip of one pose only\n', 'Inputs: plans/PLAN.md\n'))
  return d
}
test('#910 G5.2: a lock without an Inputs: line is a problem; none needs a why; a named plan runs the inputs check', () => {
  assert.match(lockProblems(LOCK.replace(/^Inputs:.*\n/m, ''), { base: dir }).join('\n'), /no `Inputs:/)
  assert.match(lockProblems(LOCK.replace(/^Inputs:.*$/m, 'Inputs: none'), { base: dir }).join('\n'), /Inputs: none.*why/)
  assert.match(lockProblems(LOCK.replace(/^Inputs:.*$/m, 'Inputs: <plan>'), { base: dir }).join('\n'), /no `Inputs:/)
  assert.deepEqual(lockProblems(LOCK, { base: dir }), [])
  const d = inputsSetup()
  try {
    assert.deepEqual(lockProblems(readFileSync(join(d, 'LOCK.md'), 'utf8'), { base: d, inputsRoot: d }), [])
    writeFileSync(join(d, 'body.blend'), 'body v3')
    assert.match(lockProblems(readFileSync(join(d, 'LOCK.md'), 'utf8'), { base: d, inputsRoot: d }).join('\n'), /CL_top.*BT_female/)
    assert.match(lockProblems(LOCK.replace(/^Inputs:.*$/m, 'Inputs: nope.md'), { base: d }).join('\n'), /Inputs: nope\.md not found/)
  } finally { rmSync(d, { recursive: true, force: true }) }
})
test('#910 G5.2: the runner prints JOB BLOCKED naming the stale input before anything starts', () => {
  const d = inputsSetup()
  try {
    writeFileSync(join(d, 'body.blend'), 'body v3')
    const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'laptop-job.mjs'), '--no-gpu', '--no-progress', 'test of the refusal', '--plan', join(d, 'PLAN.md'), '--lock', join(d, 'SUB-LOCK.md'), '--root', d, '--', 'blender.exe', '-b'],
      { encoding: 'utf8', env: { ...process.env, STUDIO_ROOT: d, LAPTOP_JOB_LOG: process.platform === 'win32' ? 'NUL' : '/dev/null', LAPTOP_JOB_LOCK_DIR: d } })
    assert.match(r.stdout, /^JOB BLOCKED .*CL_top.*BT_female/m, r.stdout + r.stderr)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

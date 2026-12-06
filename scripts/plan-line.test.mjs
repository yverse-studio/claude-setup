// #714 (failed-starts plan, slice 2): a builder start at size M or L names a plan that exists; the card names MEMORY.md. Run: node --test scripts/plan-line.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PLAN_BUILDER_ROLES, TEMPLATE_HASHES, planAbsent } from '../global/team-guard.mjs'
import { briefCheck, stripTags } from '../global/rule-guard.mjs'
import { CARD_MAX } from '../global/card-render.mjs'
import { buildCard } from './coordinator-card.mjs'

process.env.PLAN_FILE = '/nonexistent/PLAN.json'
const root = join(fileURLToPath(import.meta.url), '..', '..')
const pf = mkdtempSync(join(tmpdir(), 'plan-pf-'))
mkdirSync(join(pf, 'myproject', 'plans'), { recursive: true })
writeFileSync(join(pf, 'myproject', 'plans', 'real.md'), '# plan\n')
writeFileSync(join(pf, 'PLAN.json'), '{}')
process.env.CLAUDE_SETUP_PROJECT_FILES = pf // the stand-in for /mnt/project-files
mkdirSync(join(pf, 'lib', 'characters', 'CH_Luna'), { recursive: true })
writeFileSync(join(pf, 'lib', 'characters', 'CH_Luna', 'PLAN.md'), '# plan\n')

const head = (role, size) => `Template: x ${TEMPLATE_HASHES[0]}\nRole: ${role} · Kit: setup · Size: ${size}\nItem: M50\nAcceptance: tests pass\nModel: sonnet\nSkills: none\nStart: read MEMORY.md first\nThreads: list_threads checked, none open on this topic\nDone when: tests pass\nStop when: 3 rounds\nPrior art: obra/superpowers -> adapt, because it exists\nGate: Reviewer · x before owner`
const check = (plan, role = 'Programmer', size = 'M') => briefCheck(`<wake reason="spawn"><relay>${head(role, size)}\nPlan: ${plan}</relay></wake>`, root, null)
const locked = (out) => /^Brief check/.test(out)
const GAP = /Plan names [^\n]*which is not under [^\n]*the senior \(Planner\) writes the plan first\. Copy the plan to \/mnt\/project-files\/<project>\/plans\/ or name its issue or card/

test('G2.1: Plan: later locks and shows the asked form; a missing file locks with the gap text; a file one level under the project files starts', async () => {
  const later = await check('later')
  assert.ok(locked(later) && /Plan is there but not in the asked form[^\n]*asked: Plan: <plan file, issue or card; M or L builder: it must exist>/.test(later), later)
  const gone = await check('docs/plans/x.md')
  assert.ok(locked(gone) && GAP.test(gone), gone)
  assert.ok(!locked(await check('plans/real.md')), 'one level under the project files')
  assert.ok(locked(await check('real.md')), 'the bare name is two folders deep: not read')
})

test('G2.2: size S and a Planner at M keep today\'s check; the role list is the builders without the Planner', async () => {
  assert.ok(!locked(await check('later', 'Programmer', 'S')))
  assert.ok(!locked(await check('new', 'Planner', 'M')))
  assert.ok(!PLAN_BUILDER_ROLES.includes('Planner') && PLAN_BUILDER_ROLES.includes('Programmer'))
})

test('G2.3: a newer Plan line (a BRIEF-FIX relay comes first in the text) lifts the lock', async () => {
  const text = `<wake reason="spawn"><relay>Plan: docs/TEAMS.md\n${head('Programmer', 'M')}\nPlan: later</relay></wake>`
  assert.ok(!locked(await briefCheck(text, root, null)))
})

test('G2.4: an issue, a card link and a plan file with an item id start; a laptop path starts with a note; M24 alone locks', async () => {
  for (const ok of ['#689', 'yverse-studio/claude-setup#689', '[card](#cmsg_01ABCDEFGH)', 'https://example.com/p', 'PLAN.json M24']) assert.ok(!locked(await check(ok)), ok)
  const laptop = await check('C:\\Studio\\plans\\x.md') // path-lint: fixture
  assert.ok(!locked(laptop) && /Plan check: the Plan line names a laptop path/.test(laptop), laptop)
  const bare = await check('M24')
  assert.ok(locked(bare) && /Plan is there but not in the asked form/.test(bare), bare)
})

test('G2.5: a relative path that exists nowhere locks with the gap text; naming the project-files copy lifts it', async () => {
  assert.match(await check('docs/plans/laptop-only.md'), GAP)
  assert.ok(!locked(await check('myproject/plans/real.md')))
})

test('G2.6: team-guard check prints the gap line and exits 1', () => {
  const f = join(pf, 'brief.md')
  writeFileSync(f, `${head('Programmer', 'M')}\nPlan: docs/plans/nope.md\n`)
  const r = spawnSync(process.execPath, [join(root, 'global/team-guard.mjs'), 'check', 'Programmer', f], { cwd: root, encoding: 'utf8', env: process.env })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stdout, GAP)
  writeFileSync(f, `${head('Programmer', 'M')}\nPlan: docs/TEAMS.md\n`)
  assert.equal(spawnSync(process.execPath, [join(root, 'global/team-guard.mjs'), 'check', 'Programmer', f], { cwd: root, encoding: 'utf8', env: process.env }).status, 0)
})

test('G2.7: the card names MEMORY.md in the compaction line and stays under CARD_MAX', () => {
  const card = buildCard({ hash: 'x', date: 'd' })
  assert.match(card, /read COORDINATOR-CARD\.md and MEMORY\.md again/)
  assert.ok(card.length < CARD_MAX)
})

test('G2.9: a lib/characters path under the project files starts; an absolute missing path locks with the gap text', async () => {
  assert.ok(!locked(await check('lib/characters/CH_Luna/PLAN.md')))
  assert.match(await check('/mnt/project-files/x/none.md'), GAP)
})

test('planAbsent: injected lookups, at most 40 folders per root, a drive path and a link are no file', () => {
  const dirs = Array.from({ length: 60 }, (_, i) => ({ name: `d${i}`, isDirectory: () => true }))
  const seen = []
  const exists = (p) => { seen.push(p); return p === '/r/d39/a.md' }
  assert.equal(planAbsent('Plan: a.md', '/c', exists, () => dirs, ['/r']), null, 'found under the 40th folder of a root')
  assert.equal(planAbsent('Plan: a.md', '/r', exists, () => dirs, []), null)
  assert.equal(planAbsent('Plan: a.md', '/c', (p) => p === '/c/d40/a.md', () => dirs, []), 'a.md', 'the 41st folder is not read')
  assert.equal(planAbsent('Plan: C:\\Studio\\x.md', '/c', () => false, () => [], []), null) // path-lint: fixture
  assert.equal(planAbsent('Plan: https://x.y/z.md', '/c', () => false, () => [], []), null)
  assert.equal(planAbsent('Plan: #12', '/c', () => false, () => [], []), null)
  assert.equal(planAbsent('Plan: `/abs/p_x.md`', '/c', () => false, () => [], []), '/abs/p_x.md', 'backticks go, the underscore stays')
})

// Gate round 1 of PR 931: the fixes, each of these rows failed before.
test('fix 1: a drive path with `\\n` or `\\t` in it is one path (stripTags keeps it), a real escaped break after it still breaks', async () => {
  assert.equal(stripTags('Plan: C:\\notes\\x.md\\nAcceptance: ok'), 'Plan: C:\\notes\\x.md\nAcceptance: ok') // path-lint: fixture
  assert.equal(stripTags('a\\nb\\tc'), 'a\nb\nc')
  const out = await check('C:\\notes\\tmp\\x.md') // path-lint: fixture
  assert.ok(!locked(out) && /Plan check: the Plan line names a laptop path/.test(out), out)
})

test('fix 2: the laptop note comes only from a drive path at the start of the newest Plan line, not from https:// or an older line', async () => {
  assert.doesNotMatch(await check('https://example.com/plan'), /laptop path/)
  assert.doesNotMatch(await check('[card](https://example.com/p.md)'), /laptop path/)
  const text = `<wake reason="spawn"><relay>Plan: docs/TEAMS.md\n${head('Programmer', 'M')}\nPlan: C:\\old\\x.md</relay></wake>` // path-lint: fixture
  assert.doesNotMatch(await briefCheck(text, root, null), /laptop path/)
})

test('fix 3: a link reads its target, a drive path with a space is one path', async () => {
  assert.ok(!locked(await check('[x-PLAN.md](https://example.com/x-PLAN.md)')))
  assert.ok(!locked(await check('C:\\Users\\y\\My Projects\\plans\\x.md'))) // path-lint: fixture
  assert.ok(!locked(await check('[plan](docs/TEAMS.md)')), 'a link to a file that exists')
  assert.match(await check('[plan](docs/none/nope.md)'), GAP, 'a link to a file that is nowhere')
})

test('fix 4: all eight builder roles lock on Plan: later at M and L; size S, the Planner and a gate role start with a missing file', async () => {
  for (const role of PLAN_BUILDER_ROLES) {
    for (const size of ['M', 'L']) assert.match(await check('later', role, size), /Plan is there but not in the asked form/, `${role} ${size}`)
    assert.doesNotMatch(await check('later', role, 'S'), /Plan is there|Plan names/, `${role} S`)
  }
  for (const role of ['Planner', 'Reviewer', 'Tester', 'Researcher']) for (const size of ['M', 'L']) {
    const out = await check('docs/none/nope.md', role, size)
    assert.doesNotMatch(out, /Plan names|Plan is there/, `${role} ${size}`)
  }
  assert.deepEqual(PLAN_BUILDER_ROLES, ['Programmer', 'Designer', 'Animator', 'Character TD', 'Story Writer', 'Game Designer', 'Content Designer', 'Sound Designer'])
})

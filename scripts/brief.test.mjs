import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { classify, decide, rosterNames, kitNames } from '../global/team-guard.mjs'
import { buildBrief, BriefError, roleLines } from './brief.mjs'
import { briefCheck } from '../global/rule-guard.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
const SONNET = teams.match(/Sonnet \((claude-[\w.-]+)\)/)[1]
const FABLE = teams.match(/Fable \((claude-[\w.-]+)\)/)[1]
const OPUS = teams.match(/Opus \((claude-[\w.-]+)\)/)[1]
const START = 'mcp__hearthbot__start_thread'
const FULL = '\nGate: Reviewer thread before owner\nItem: M30\nPlan: #714\nAcceptance: node --test passes\nModel: claude-x-1\nThreads: list_threads checked, none open on this topic\nPrior art: none, because a test brief\nSkills: x\nDone when: node --test passes\nStop when: two rounds\nStart: read MEMORY.md first, then CLAUDE.md'

// The gap #453 left: team-guard checked the kit but never the role name.
test('team-guard blocks a Role that is neither none nor a Roster name, and says which names exist', () => {
  const bad = decide(START, { brief: `Role: Architect · Kit: setup · Size: M${FULL}`, title: 'Architect · x', model: SONNET }, [], [], teams)
  assert.match(bad.block ?? '', /Role: Architect is no role in docs\/TEAMS\.md[\s\S]*Programmer/)
  const ok = (role) => decide(START, { brief: `Role: ${role} · Kit: setup · Size: S${FULL}`, title: 'x', model: SONNET }, [], [], teams)
  assert.deepEqual(ok('Programmer'), {}, 'a Roster role passes')
  assert.deepEqual(ok('none'), {}, 'Role: none (a mini task) passes')
  assert.match(decide(START, { brief: `Role: Programer · Kit: setup · Size: S${FULL}`, model: SONNET }, [], [], teams).block ?? '', /Programer is no role/, 'a typo is caught')
})

test('team-guard still blocks an unknown Kit (the half #453 had), so a brief with a bad Role or Kit never starts', () => {
  const bad = decide(START, { brief: `Role: Programmer · Kit: content · Size: M${FULL}`, title: 'Programmer · x', model: OPUS }, [], [], teams)
  assert.match(bad.block ?? '', /Kit: content is no kit[\s\S]*setup/)
})

test('a name that only starts with a Roster role is no role (Programmers, Programmer-X, Designerin)', () => {
  const run = (role) => decide(START, { brief: `Role: ${role} · Kit: setup · Size: S${FULL}`, title: 'x', model: SONNET }, [], [], teams)
  for (const bad of ['Programmers', 'Programmer-X', 'ProgrammerFoo', 'Programmer/Hacker']) assert.match(run(bad).block ?? '', /is no role/, bad)
  for (const good of ['Programmer', 'programmer', 'PROGRAMMER', 'Programmer (setup)']) assert.deepEqual(run(good), {}, good)
})

test('every Roster table row is parsed by rosterNames, so a new role cannot drop out silently', () => {
  const roster = teams.slice(teams.indexOf('\n## Roster'), teams.indexOf('\n## Kits'))
  const rows = roster.split('\n').filter((l) => /^\| [^|]*\(\[`[^|]*\.md`\]/.test(l))
  assert.equal(rosterNames(teams).length, rows.length, 'every row with a playbook link is a role name')
})

test('rosterNames and kitNames read docs/TEAMS.md, no list of their own', () => {
  assert.ok(rosterNames(teams).includes('Programmer') && rosterNames(teams).includes('Social Lead'))
  assert.ok(kitNames(teams).includes('setup') && kitNames(teams).includes('story'))
  assert.deepEqual(rosterNames(''), [])
})

const FIELDS = { item: 'M1', plan: 'gate.md', acceptance: 'tests pass', threads: 'list_threads checked, none open on this topic', priorArt: 'yverse-studio/claude-setup checked -> adapt, because it exists', done: 'node --test passes', stop: 'two rounds', what: 'x', start: 'CLAUDE.md', sheet: 'n/a no body, face or outfit job', preGate: 'gate/x/PREGATE.md', level: 'research research/x.md · plan plans/x-PLAN.md · design design/x.md' }

// The property the owner asked for: a generated brief always passes the guard. Every Roster role x kit x size either
// yields a brief decide() lets through, or the generator refuses it with the same reason badTeam gives; none is silently wrong.
test('for every Roster role x kit x size the generated brief passes team-guard, or the generator refuses with the guard\'s reason', () => {
  let built = 0
  let refused = 0
  for (const role of rosterNames(teams)) for (const kit of kitNames(teams)) for (const size of ['S', 'M', 'L']) {
    let out
    try { out = buildBrief({ role, kit, size, ...FIELDS, tester: 'Tester · x', researcher: 'Researcher, opus', teams }) } catch (e) {
      assert.ok(e instanceof BriefError, `${role}/${kit}/${size}: ${e.message}`)
      // The backstop (decide() after building) is not a reason: a refusal there means the generator built what the guard refuses.
      assert.doesNotMatch(e.message, /fails team-guard/, `${role}/${kit}/${size} built a brief the guard refuses: ${e.message}`)
      refused++
      continue
    }
    built++
    const got = decide(START, { brief: out.brief, title: out.title, model: out.model }, [], [], teams)
    assert.deepEqual(got, {}, `${role}/${kit}/${size} refused by team-guard: ${got.block}\n${out.brief}`)
  }
  assert.ok(built > 40 && refused > 20, `built ${built}, refused ${refused}`)
})

test('the lines the guard demands are built or asked for, never dropped: Sheet, Target image, Source, Tester', () => {
  const { sheet, ...noSheet } = FIELDS
  const need = (f, re) => assert.throws(() => buildBrief({ teams, role: 'Programmer', kit: 'game', size: 'M', ...f }), (e) => e instanceof BriefError && re.test(e.message) && !/fails team-guard/.test(e.message))
  need(noSheet, /--sheet/)
  const { level, ...noLevel } = FIELDS
  need(noLevel, /--level/)
  need({ ...FIELDS, sheet: 'docs/cast.md' }, /--target-image, --source/)
  need({ ...FIELDS, sheet: 'docs/cast.md', targetImage: 'lib/characters/CH_x/approval/A.png' }, /--source/)
  need({ ...FIELDS, sheet: 'n/a' }, /10\+ characters|reason/)
  assert.throws(() => buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'L', ...FIELDS }), (e) => /--tester/.test(e.message))
  const full = buildBrief({ teams, role: 'Programmer', kit: 'game', size: 'M', ...FIELDS, sheet: 'docs/cast.md', targetImage: 'lib/characters/CH_x/approval/A.png', source: 'lib/characters/CH_x/source/A.blend' })
  assert.match(full.brief, /\nSheet: docs\/cast\.md\nTarget image: lib\/characters\/CH_x\/approval\/A\.png\nSource: lib\/characters\/CH_x\/source\/A\.blend\n/)
  assert.deepEqual(decide(START, { brief: full.brief, title: full.title, model: full.model }, [], [], teams), {})
  assert.match(buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'L', ...FIELDS, tester: 'Tester · x' }).brief, /\nTester: Tester · x\n/)
  assert.doesNotThrow(() => buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'M', ...FIELDS, what: 'Fix the brief check for Kit: game threads.' }), 'a setup brief that quotes Kit: game needs no Level line')
})

test('a role row that names no model tier is refused, not defaulted; the index prints the raw cell', () => {
  assert.throws(() => buildBrief({ teams, role: 'Project Manager', kit: 'setup', size: 'M', ...FIELDS }), (e) => e instanceof BriefError && /Project Manager/.test(e.message) && /no model tier/.test(e.message))
  assert.match(roleLines(teams).find((l) => l.startsWith('Project Manager:')), /Model: as yskills sets it/)
})

test('the generator refuses an unknown role or kit and lists the valid ones; a missing field is named, never guessed', () => {
  assert.throws(() => buildBrief({ role: 'Modeller', kit: 'setup', size: 'S', ...FIELDS, teams }), (e) => e instanceof BriefError && /Modeller/.test(e.message) && /Programmer/.test(e.message))
  assert.throws(() => buildBrief({ role: 'Programmer', kit: 'content', size: 'S', ...FIELDS, teams }), (e) => e instanceof BriefError && /content/.test(e.message) && /setup/.test(e.message))
  assert.throws(() => buildBrief({ role: 'Programmer', kit: 'setup', size: 'S', teams }), (e) => e instanceof BriefError && /done/.test(e.message) && /prior-art/.test(e.message) && /threads/.test(e.message))
})

test('the brief carries the role\'s Model and playbook from the Roster, and the title of a size M thread', () => {
  const p = buildBrief({ role: 'Programmer', kit: 'setup', size: 'M', ...FIELDS, teams })
  assert.equal(p.model, teams.match(/Opus \((claude-[\w.-]+)\)/)[1], 'the id comes from the Models line: the M lead is Opus (yskills 2026-11-22)')
  assert.match(p.brief, /^Template: Programmer \w{8}\nRole: Programmer · Kit: setup · Size: M\nModel: claude-[\w.-]+\n/)
  assert.match(p.brief, /Skills: .claude\/skills\/operator\/roles\/programmer\.md/)
  assert.match(p.title, /^Programmer · /)
})

test('roleLines gives one line per Roster role with its kits and model, for the coordinator index', () => {
  const lines = roleLines(teams)
  assert.ok(lines.length >= 15)
  assert.match(lines.find((l) => l.startsWith('Programmer:')), /Kit: .*setup.*Model: sonnet/)
})

test('roleLines tells subagent-only roles from thread roles by their Runs-as cell', () => {
  assert.match(roleLines(teams).find((l) => l.startsWith('Reviewer:')), /Runs as: subagent/)
})

test('the CLI never takes the next flag as a value, and names a bad --sheet', () => {
  const run = (...a) => spawnSync(process.execPath, [join(root, 'scripts/brief.mjs'), ...a], { encoding: 'utf8' })
  const r = run('--role', 'Programmer', '--kit', 'setup', '--size', 'S', '--item', '--threads', 'x')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--item needs a value/)
})

test('the CLI exits non-zero with the valid list on a bad role, and prints a passing brief otherwise', () => {
  const run = (...a) => spawnSync(process.execPath, [join(root, 'scripts/brief.mjs'), ...a], { encoding: 'utf8' })
  const bad = run('--role', 'Architect', '--kit', 'setup', '--size', 'S')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /Programmer/)
  const good = run('--role', 'Programmer', '--kit', 'setup', '--size', 'S', '--item', 'M1', '--plan', 'gate.md', '--acceptance', 'tests pass', '--threads', 'list_threads checked, none open on this topic', '--prior-art', 'scripts/brief.mjs checked -> adapt, because y', '--done', 'tests pass', '--stop', 'two rounds', '--start', 'CLAUDE.md')
  assert.equal(good.status, 0, good.stderr)
  assert.match(good.stdout, /^Template: Programmer \w{8}\nRole: Programmer · Kit: setup · Size: S\n/)
})

// CompanyXY 2026-11-12 (yskills' message 13:23, points 4 and 5): fresh Reviewer threads were blocked because their Prior art did not name
// gate.md and the kit checks, and gates were planned only after the owner complained. The generator writes both; the guard demands the second.
test('a generated gate-role brief names gate.md and the kit checks in Prior art by itself, and passes the thread-side gate check', async () => {
  const { priorArt, ...noPrior } = FIELDS
  const spawn = (b) => `<wake reason="spawn">\n${b}\n</wake>`
  for (const role of ['Reviewer', 'Tester', 'Security', 'Legal', 'Playtester']) {
    const kit = role === 'Playtester' ? 'game' : role === 'Legal' ? 'site' : 'setup'
    const out = buildBrief({ teams, role, kit, size: 'S', ...noPrior })
    assert.match(out.brief, new RegExp(`\\nPrior art: [^\\n]*\\bgate\\.md\\b[^\\n]*\\b${kit}\\b`), role)
    assert.equal(await briefCheck(spawn(out.brief), root), '', `${role}: the thread-side gate check passes`)
  }
  const own = buildBrief({ teams, role: 'Reviewer', kit: 'setup', size: 'S', ...FIELDS, priorArt: 'our review notes -> adapt, because they exist' })
  assert.match(own.brief, /Prior art: [^\n]*gate\.md[^\n]*our review notes/, 'a given Prior art keeps its words and gains gate.md')
  const handWritten = `Role: Reviewer · Kit: setup · Size: S${FULL}`
  assert.match(await briefCheck(spawn(handWritten), root), /^Brief repair \(no block\)[\s\S]*gate\.md/, 'the hand-written brief without gate.md blocked two Reviewer threads; now it is told to read gate.md')
})

test('Character TD is a sheet role and a gate builder: the generated game brief asks for Sheet, Target image, Source and Gate, and passes once filled (gate #483 r2, F5)', () => {
  const { sheet, ...noSheet } = FIELDS
  assert.throws(() => buildBrief({ teams, role: 'Character TD', kit: 'game', size: 'L', ...noSheet, preGate: 'gate/x/PREGATE.md' }), (e) => e instanceof BriefError && /--sheet/.test(e.message))
  const full = buildBrief({ teams, role: 'Character TD', kit: 'game', size: 'L', ...FIELDS, preGate: 'gate/x/PREGATE.md', sheet: 'docs/cast.md', targetImage: 'lib/characters/CH_x/approval/A.png', source: 'lib/characters/CH_x/source/A.blend', gate: 'Reviewer · fit round 1 before owner' })
  assert.match(full.brief, /\nSheet: docs\/cast\.md\nTarget image: lib\/characters\/CH_x\/approval\/A\.png\nSource: lib\/characters\/CH_x\/source\/A\.blend\n/)
  assert.match(full.brief, /\nGate: Reviewer · fit round 1 before owner\n/)
  assert.deepEqual(decide(START, { brief: full.brief, title: full.title, model: full.model }, [], [], teams), {})
  const noGate = decide(START, { brief: full.brief.replace(/\nGate:[^\n]*/, ''), title: full.title, model: full.model }, [], [], teams)
  assert.equal(noGate.block, undefined, 'a Character TD brief at L without the Gate line is no block since #761')
  assert.ok(classify(full.brief.replace(/\nGate:[^\n]*/, '')).recoverable.some((f) => f.key === 'Gate'), 'the gap is recoverable: the thread asks the coordinator for the Reviewer')
})

test('a builder, designer or animator brief at size L needs `Gate: <reviewer thread> before owner`; gate roles, size S and size M do not', () => {
  const ask = (role, kit, size, extra = '') => decide(START, { brief: `Role: ${role} · Kit: ${kit} · Size: ${size}${size === 'L' && role === 'Programmer' ? '\nTester: Tester · x' : ''}${FULL.replace(/\nGate:[^\n]*/, '')}${extra}`, title: `${role} · x`, model: role === 'Programmer' && size !== 'S' ? OPUS : SONNET }, [], [], teams)
  const gateGap = (role, kit, size, extra = '') => classify(`Role: ${role} · Kit: ${kit} · Size: ${size}${size === 'L' && role === 'Programmer' ? '\nTester: Tester · x' : ''}${FULL.replace(/\nGate:[^\n]*/, '')}${extra}`).recoverable.some((f) => f.key === 'Gate')
  for (const [role, kit] of [['Programmer', 'setup'], ['Designer', 'site'], ['Animator', 'game']]) {
    assert.ok(gateGap(role, kit, 'L', role === 'Animator' ? '\nSheet: n/a scene animation, no body model' : ''), `${role} L without the line is a recoverable Gate gap (no block since #761)`)
  }
  assert.ok(!gateGap('Programmer', 'setup', 'S'), 'size S needs none')
  assert.ok(!gateGap('Programmer', 'setup', 'M'), 'size M: a missing Gate line is a fill, not an ask (#780)')
  assert.deepEqual(ask('Programmer', 'setup', 'L', '\nGate: Reviewer · x before owner'), {}, 'with the line it starts')
  assert.ok(gateGap('Programmer', 'setup', 'L', '\nGate: later'), 'the line says before owner')
  assert.deepEqual(decide(START, { brief: `Role: Reviewer · Kit: setup · Size: M${FULL.replace(/\nGate:[^\n]*/, '')}`.replace('Prior art: none, because a test brief', 'Prior art: gate.md and the setup checks -> adapt, because they exist'), title: 'Reviewer · x', model: teams.match(/Fable \((claude-[\w.-]+)\)/)[1] }, [], [], teams), {}, 'a gate role is not asked for a Gate line')
})

test('the generator fills the Gate line for builder, designer and animator briefs at size M and L', () => {
  const m = buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'L', ...FIELDS, tester: 'Tester · x' })
  assert.match(m.brief, /\nGate: Reviewer · x before owner\n/)
  assert.match(buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'L', ...FIELDS, tester: 'Tester · x', gate: 'Reviewer · fit round 2' }).brief, /\nGate: Reviewer · fit round 2 before owner\n/)
  assert.match(buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'M', ...FIELDS }).brief, /\nGate: Reviewer · x before owner\n/)
  assert.doesNotMatch(buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'S', ...FIELDS }).brief, /\nGate:/)
  assert.doesNotMatch(buildBrief({ teams, role: 'Reviewer', kit: 'setup', size: 'M', ...FIELDS }).brief, /\nGate:/)
})

// Gate round 2: extra words after the role must not skip the demand; a Gate line must name a reviewer or say why no owner-facing result exists.
test('the Gate demand cannot be skipped with words after the role, and a Gate line names a reviewer or says why none is needed', () => {
  const noGate = `\nTester: Tester · x${FULL.replace(/\nGate:[^\n]*/, '')}`
  const ask = (roleLine, gate) => decide(START, { brief: `${roleLine} · Kit: setup · Size: L${noGate}${gate ? `\nGate: ${gate}` : ''}`, title: 'Programmer · x', model: OPUS }, [], [], teams)
  const gap = (roleLine, gate) => classify(`${roleLine} · Kit: setup · Size: L${noGate}${gate ? `\nGate: ${gate}` : ''}`).recoverable.some((f) => f.key === 'Gate')
  assert.ok(gap('Role: Programmer for slice 2'))
  assert.ok(gap('Role: Programmer - slice 2'))
  for (const bad of ['none before owner', 'skipped, not before owner', 'later', 'n/a', 'n/a no']) assert.ok(gap('Role: Programmer', bad), bad)
  for (const good of ['Reviewer · fit round 2 before owner', 'Tester · app before owner', 'n/a no owner-facing result, a CI script only']) assert.deepEqual(ask('Role: Programmer', good), {}, good)
})

test('the generator passes a `--gate n/a <why>` through and refuses a Gate that names no reviewer', () => {
  const g = (gate) => () => buildBrief({ teams, role: 'Programmer', kit: 'setup', size: 'L', ...FIELDS, tester: 'Tester · x', gate })
  assert.match(g('n/a no owner-facing result, a CI script only')().brief, /\nGate: n\/a no owner-facing result, a CI script only\n/)
  assert.throws(g('none'), (e) => e instanceof BriefError && /--gate/.test(e.message))
  assert.throws(g('n/a'), (e) => e instanceof BriefError && /--gate/.test(e.message))
})

test('the Gate line has a home: its BRIEF_FIELDS row and the owner-facing rule in gate.md, tagged advisory (the start call repairs a missing line)', () => {
  const gate = readFileSync(join(root, '.claude/skills/operator/gate.md'), 'utf8')
  assert.match(gate, /Owner-facing results[^\n]*Gate:[^\n]*\[advisory\]/)
})

// M30: the coordinator has no Bash, so each role's brief is a rendered file it fills; a filled file must pass team-guard at every size it offers.
test('a rendered brief file per role passes team-guard once its <...> are filled, at every size and model it offers', async () => {
  const { briefFile, briefFileName, modelFor } = await import('./brief.mjs')
  const { rosterNames } = await import('../global/team-guard.mjs')
  const roles = rosterNames(teams).filter((r) => briefFile(r, teams))
  assert.ok(roles.length >= 10 && !roles.includes('Project Manager'), 'the roles with a model tier have a file, the project chat has none')
  for (const role of roles) {
    const block = briefFile(role, teams).match(/```\n([\s\S]*?)```/)[1]
    const cell = block.match(/Kit: <([^>]+)>/)[1].split(' | ')
    const offered = block.match(/Size: <([^>]+)>/)[1].split('|')
    for (const [name, only] of cell.map((c) => [c.match(/^[\w-]+/)[0], c.match(/size ([SML]( or [SML])*) only/)?.[1].split(' or ')])) for (const size of only ?? offered) {
      const kit = name
      const model = modelFor(role, size, teams)
      const filled = block.split('\n').filter((l) => !/^(Target image|Source|Topic):/.test(l) && (size === 'L' || !/^Tester:/.test(l)))
        .map((l) => l.replace(/^Sheet: .*/, 'Sheet: n/a this slice is no body, face or outfit job').replace(/^Level: .*/, 'Level: n/a fixture slice, no play or look change').replace(/Size: <[^>]+>/, `Size: ${size}`).replace(/Kit: <[^>]+>/, `Kit: ${kit}`)
          .replace(/^Model: .*/, `Model: ${model}`).replace(/^Gate: .*/, 'Gate: Reviewer · x before owner')
          .replace(/<[^>\n]+>/g, (m) => (/PLAN\.json/.test(m) ? 'M30' : /^<plan file/.test(m) ? '#714' : /^<sources/.test(m) ? 'obra/superpowers' : /^<the project's proven list/.test(m) ? 'the project proven list, copies the Saki outfits fit' : 'something concrete for this task'))).join('\n')
      const out = decide(START, { brief: filled, title: `${role} · x`, model }, [], [], teams)
      assert.equal(out.block, undefined, `${role} at ${size}: ${out.block}`)
    }
    assert.match(briefFileName(role), /^[a-z0-9-]+\.md$/)
  }
  assert.equal(modelFor('Planner', 'L', teams), teams.match(/Opus \((claude-[\w.-]+)\)/)[1])
  assert.match(briefFile('Planner', teams), /^Model: claude-opus[\w.-]*$/m, 'yskills 2026-12-23: the Planner file names Opus 5.6, one model for every size')
})

test('the brief file of a role on xhigh names the effort, the others do not (yskills 2026-12-23)', async () => {
  const { briefFile, modelFor } = await import('../global/card-render.mjs')
  for (const size of ['M', 'L']) assert.equal(modelFor('Programmer', size, teams), OPUS, size)
  assert.match(briefFile('Programmer', teams), / at size M and L; size S [^)]*\), `effort` xhigh at M and L;/)
  for (const role of ['Planner', 'Reviewer']) assert.match(briefFile(role, teams), / at size M\), `effort` xhigh;/, role)
  assert.doesNotMatch(briefFile('Tester', teams), /`effort`/)
})

test('#689: an Animator or Character TD brief is generated only with --pre-gate, and carries the line', () => {
  const { preGate, ...noPreGate } = FIELDS
  for (const role of ['Animator', 'Character TD']) {
    assert.throws(() => buildBrief({ teams, role, kit: 'game', size: 'M', ...noPreGate }), (e) => e instanceof BriefError && /--pre-gate/.test(e.message), role)
    assert.match(buildBrief({ teams, role, kit: 'game', size: 'M', ...FIELDS, sheet: 'n/a no body, face or outfit job', gate: 'Reviewer · x before owner' }).brief, /^Pre-gate: gate\/x\/PREGATE\.md$/m, role)
  }
  assert.doesNotMatch(buildBrief({ teams, role: 'Programmer', kit: 'game', size: 'M', ...FIELDS, sheet: 'n/a no body, face or outfit job', targetImage: 'n/a this slice changes no look at all' }).brief, /Pre-gate/)
})

// #702: the CLI names the missing flag and exits 2; with both flags its output is a brief the guard starts.
test('#702: brief.mjs exits 2 naming --target-image when a real sheet has no target, and passes decide() with both flags', async () => {
  const { spawnSync } = await import('node:child_process')
  const args = ['--role', 'Character TD', '--kit', 'game', '--size', 'M', '--item', 'M1', '--plan', 'gate.md', '--acceptance', 'tests pass', '--threads', 'list_threads checked, none open on this topic',
    '--prior-art', 'yverse-studio/claude-setup checked -> adapt, because it exists', '--done', 'node --test passes', '--stop', 'two rounds', '--what', 'x', '--pre-gate', 'gate/x/PREGATE.md', '--json']
  const cli = (more, sheet = 'docs/cast.md') => spawnSync(process.execPath, [join(root, 'scripts', 'brief.mjs'), ...args, '--sheet', sheet, ...more], { encoding: 'utf8' })
  const none = cli([])
  assert.equal(none.status, 2)
  assert.match(none.stderr, /missing, never guessed: --target-image, --source/)
  assert.doesNotMatch(none.stderr, /look-lock/)
  const built = cli(['--target-image', 'lib/characters/CH_x/approval/A.png', '--source', 'lib/characters/CH_x/source/A.blend'])
  assert.equal(built.status, 0, built.stderr)
  const out = JSON.parse(built.stdout)
  assert.match(out.brief, /\nSheet: docs\/cast\.md\nTarget image: lib\/characters\/CH_x\/approval\/A\.png\nSource: lib\/characters\/CH_x\/source\/A\.blend\n/)
  assert.deepEqual(decide(START, { brief: out.brief, title: out.title, model: out.model }, [], [], teams), {})
  // A Character TD has no n/a: the generator says so in its own words, not as a guard failure after the fact.
  const na = cli(['--target-image', 'n/a this slice changes no look at all', '--source', 'x/y'])
  assert.equal(na.status, 2)
  assert.match(na.stderr, /--target-image/)
  // With `--sheet n/a <why>` neither flag is asked for and neither line is written.
  const noSheet = cli([], 'n/a a rig check, no body, face or outfit job')
  assert.equal(noSheet.status, 0, noSheet.stderr)
  assert.doesNotMatch(JSON.parse(noSheet.stdout).brief, /Target image|Source:/)
})

// #911: the brief file of a role carries its Decides row.
test('#911: every rendered briefs/<role>.md names the role\'s Decides alone and Never cells', async () => {
  const { renderBrief } = await import('../global/card-render.mjs')
  const { roleOf } = await import('../global/rule-guard.mjs')
  let n = 0
  for (const role of rosterNames(teams)) {
    const file = renderBrief(role, teams)
    if (!file) continue
    n++
    const decides = roleOf(`Role: ${role} · Kit: setup · Size: S`, teams).decides.trim()
    assert.ok(decides && file.includes(decides), `${role}: brief file lacks its Decides row`)
  }
  assert.ok(n > 10)
})

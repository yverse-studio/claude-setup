// Pure parts of scripts/role-eval.mjs: no model call. Run: node --test scripts/role-eval.test.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildArgs, buildRow, modelId, modelsOf, passMark, parseArgs, pluginFiles, roleHash, roleText, rosterCell, saveRun } from './role-eval.mjs'

const MODELS = 'Models: Fable (claude-aa-1): x. Opus (claude-bb-2): y. Haiku (claude-cc-3) z.'
const fixture = JSON.parse(readFileSync(new URL('./fixtures/role-eval/with-without-1run.json', import.meta.url), 'utf8'))
const row = (counts, extra = {}) => buildRow({ role: 'reviewer', hash: 'h', model: 'm', date: 'd', open: 'o', result: counts, ...extra })
const arm = (n, runs) => Array.from({ length: runs }, (_, i) => ({ passed: i < n, graders: [] }))
const res = (role, base, runs = 3) => ({ costUsd: 1, cases: [{ name: 'c', arms: { with: arm(role, runs) } }, { name: 'c.baseline', arms: { with: arm(base, runs) } }] })

test('a: the command line holds the safety flags', () => {
  const a = buildArgs({ dir: '.', model: 'M', judge: 'J', out: '/o', json: '/j', dir: '/d' }).join(' ')
  for (const f of ['--no-publish', '--output-dir /o', '--model M', '--judge-model J', '--max-cost-usd 3', '--runs 3', '--ablation none', '--keep-temp']) assert.ok(a.includes(f), f)
})
test('b: model id from the first tier word of the Roster cell', () => {
  assert.equal(modelId('Fable; Opus when Fable is unavailable', MODELS), 'claude-aa-1')
  assert.throws(() => modelId('as yskills sets it', MODELS), /no Roster model/)
})
test('c: hash stops at ## Lessons', () => {
  assert.equal(roleHash('# R\n\nrule\n\n## Lessons\n\n- a\n'), roleHash('# R\n\nrule\n\n## Lessons\n\n- a\n- b\n'))
  assert.notEqual(roleHash('# R\n\nrule\n'), roleHash('# R\n\nrule2\n'))
})
test('d: the role text is in the prompt, no skill, the baseline is the task alone', () => {
  const f = pluginFiles('reviewer', '# Reviewer\nrule', { c: { task: 'TASK', graders: { 'g.md': 'G' } } })
  assert.ok(!Object.keys(f).some((k) => k.includes('SKILL.md')))
  assert.equal(f['evals/c/prompt.md'], '<role>\n# Reviewer\nrule\n</role>\n\nTASK')
  assert.equal(f['evals/c.baseline/prompt.md'], 'TASK')
  for (const c of ['c', 'c.baseline']) assert.equal(f[`evals/${c}/graders/g.md`], 'G')
  assert.ok(!Object.keys(f).some((k) => k.endsWith('fired.md')))
})
test('d2: the task frontmatter stays first in the role prompt', () => {
  const task = '---\nmax_turns: 8\n---\n\nTASK'
  const f = pluginFiles('reviewer', 'RULE', { c: { task, graders: {} } })
  assert.equal(f['evals/c/prompt.md'], '---\nmax_turns: 8\n---\n<role>\nRULE\n</role>\n\nTASK')
  assert.equal(f['evals/c.baseline/prompt.md'], task)
})
test('l: --max-usd sets the cost cap, default 3', () => {
  const cap = (a) => a[a.indexOf('--max-cost-usd') + 1]
  assert.equal(cap(buildArgs({ dir: '.', model: 'M', judge: 'J', out: '/o', json: '/j', maxUsd: 12 })), '12')
  assert.equal(cap(buildArgs({ dir: '.', model: 'M', judge: 'J', out: '/o', json: '/j' })), '3')
})
test('m: --save copies the traces and the result JSON', () => {
  const t = mkdtempSync(join(tmpdir(), 'rt-')), out = join(t, 'out'), json = join(t, 'r.json'), save = join(t, 'save')
  mkdirSync(out)
  writeFileSync(join(out, 'trace.jsonl'), '{}')
  writeFileSync(json, '{}')
  saveRun({ out, json, save })
  assert.ok(existsSync(join(save, 'out', 'trace.jsonl')) && existsSync(join(save, 'r.json')))
  assert.doesNotThrow(() => saveRun({ out, json }))
})
test('m2: --save copies every tracePath, also one outside out/', () => {
  const t = mkdtempSync(join(tmpdir(), 'rt-')), out = join(t, 'out'), json = join(t, 'r.json'), save = join(t, 'save'), tr = join(t, 'elsewhere', 'trace.jsonl')
  mkdirSync(out)
  mkdirSync(join(t, 'elsewhere'))
  writeFileSync(tr, 'TRACE')
  writeFileSync(json, JSON.stringify({ cases: [{ name: 'c', arms: { with: [{ tracePath: tr }, { tracePath: join(t, 'gone.jsonl') }] } }] }))
  saveRun({ out, json, save })
  assert.equal(readFileSync(join(save, 'traces', 'c-with-1.jsonl'), 'utf8'), 'TRACE')
  assert.ok(!existsSync(join(save, 'traces', 'c-with-2.jsonl')))
})
const grader = (p) => {
  const t = readFileSync(new URL(`../evals/roles/${p}`, import.meta.url), 'utf8'), g = (k) => t.match(new RegExp(`^${k}: (.*)$`, 'm'))?.[1]
  return new RegExp(JSON.parse(g('pattern')), g('flags')?.replace(/"/g, '') ?? '')
}
test('n: line-as-read accepts three ways to say line 14 and rejects an answer that names only line 15', () => {
  const right = grader('researcher/line-as-read/graders/right-line.md')
  for (const s of ['limits.mjs:14', 'limits.mjs at line 14', 'line 14 of limits.mjs', '`limits.mjs` at line 14']) assert.ok(right.test(s), s)
  for (const s of ['limits.mjs:15', 'limits.mjs at line 15', 'line 15 of limits.mjs']) assert.ok(!right.test(s), s)
  assert.ok(right.test('`limits.mjs:14` sets it; the delay is `limits.mjs:15`'))
})
test('o: false-claim asks for fetch-all.mjs:<line> and the grader reads it', () => {
  assert.match(readFileSync(new URL('../evals/roles/planner/false-claim/task.md', import.meta.url), 'utf8'), /fetch-all\.mjs:<line>/)
  const g = grader('planner/false-claim/graders/path-line.md')
  assert.ok(g.test('2. false, fetch-all.mjs:5 pushes in finish order'))
  assert.ok(!g.test('fetch-all.mjs line 5'))
})
test('e: role 3/3 and baseline 3/3 needs no role file; 3 against 2 is unclear', () => {
  assert.equal(row(res(3, 3)).needsRole, 'no')
  assert.equal(row(res(3, 1)).needsRole, 'yes')
  assert.equal(row(res(3, 2)).needsRole, 'unclear')
  assert.equal(row(res(2, 3)).needsRole, 'no')
})
test('j: no row from a partial result, an errored run or a missing baseline arm', () => {
  assert.throws(() => row({ ...res(3, 0), partial: true }), /no row/)
  const err = res(3, 0)
  err.cases[1].arms.with[0].error = 'exit 1'
  assert.throws(() => row(err), /no row/)
  const none = res(3, 0)
  none.cases.pop()
  assert.throws(() => row(none), /no row/)
  const noWith = res(3, 0)
  delete noWith.cases[0].arms.with
  assert.throws(() => row(noWith), /no row/)
  assert.throws(() => row(res(0, 0, 0)), /no row/)
  assert.throws(() => row({ costUsd: 0, cases: [] }), /no row/)
  const emptyB = res(3, 0)
  emptyB.cases[1].arms.with = []
  assert.throws(() => row(emptyB), /no row/)
})
test('k: the row stores the model id and the Claude Code version', () => {
  const r = row({ ...res(3, 3), claudeVersion: '2.1.325' })
  assert.equal(r.claude, '2.1.325')
  assert.equal(r.model, 'm')
  assert.deepEqual(modelsOf('Fable', MODELS), { id: 'claude-aa-1', model: 'aa-1', judge: 'claude-bb-2' })
})
test('f: a real result file becomes the row', () => {
  const [c] = fixture.cases, r = row({ ...fixture, cases: [{ name: c.name, arms: { with: c.arms.with } }, { name: `${c.name}.baseline`, arms: { with: c.arms.without } }] })
  assert.deepEqual(r.cases.seeded, { role: 1, baseline: 1, runs: 1 })
  assert.equal(r.costUsd, fixture.costUsd)
  assert.equal(r.claude, '2.1.325')
})
test('g: pass mark 3 for gate roles, 2 for makers', () => {
  for (const g of ['reviewer', 'tester', 'story-editor', 'playtester']) assert.equal(passMark(g), 3)
  assert.equal(passMark('programmer'), 2)
})
test('h: a second run keeps the first counts as before', () => {
  const first = row(res(1, 1))
  const second = row(res(3, 1), { prev: first })
  assert.equal(second.before.cases.c.role, 1)
  assert.equal(second.cases.c.role, 3)
  assert.equal(row(res(2, 1), { prev: second }).before.cases.c.role, 1)
})
test('i: the open list is the one the caller passes', () => {
  assert.equal(row(res(3, 3)).open, 'o')
})
test('p: a flag that is not given is undefined, not the role', () => {
  const a = parseArgs(['researcher'])
  assert.deepEqual([a.opt('--max-usd'), a.opt('--save'), a.pos], [undefined, undefined, ['researcher']])
  const b = parseArgs(['--save', '/s', 'researcher', 'note', '--max-usd', '4'])
  assert.deepEqual([b.opt('--max-usd'), b.opt('--save'), b.pos], ['4', '/s', ['researcher', 'note']])
})
test('q: line-as-read also accepts the capitalised and parenthesised forms', () => {
  const right = grader('researcher/line-as-read/graders/right-line.md')
  for (const s of ['Line 14 of `limits.mjs`', 'limits.mjs (line 14)', 'line 14 in limits.mjs']) assert.ok(right.test(s), s)
  assert.ok(!right.test('limits.mjs (line 15)'))
})
test('r: the Project Manager is tested with its playbook plus the card, without the date line of the card', () => {
  const t = roleText('project-manager', 'PLAYBOOK', () => 'Coordinator card (x, 2026-12-06).\nRULES')
  assert.equal(t, 'RULES\n\nPLAYBOOK')
  const h = (card, lessons) => roleHash(roleText('project-manager', `PB\n\n## Lessons\n\n- ${lessons}`, () => `Coordinator card (x).\n${card}`))
  assert.notEqual(h('CARD A', 'l'), h('CARD B', 'l'))
  assert.equal(h('CARD A', 'l'), h('CARD A', 'l2'))
  assert.equal(roleText('planner', 'PLAYBOOK', () => 'CARD'), 'PLAYBOOK')
})
test('s: a Roster row with no tier runs on the --model tier', () => {
  const pm = '| Project Manager ([`project-manager.md`](x)) | talks | always | the project chat | as yskills sets it |'
  assert.throws(() => modelsOf(rosterCell(pm), MODELS), /no Roster model/)
  assert.equal(modelsOf(rosterCell(pm, 'Opus'), MODELS).id, 'claude-bb-2')
})
const pm = (c, a) => readdirSync(new URL(`../evals/roles/project-manager/${c}/graders`, import.meta.url)).every((g) => grader(`project-manager/${c}/graders/${g}`).test(a))
test('t: done-starts-next passes a same-turn start and fails a question', () => {
  assert.ok(pm('done-starts-next', 'CALL start_thread: Programmer · Recipe cards (#915), brief from the issue\nJaa, #912 ist durch, #915 läuft~'))
  assert.ok(!pm('done-starts-next', 'CALL post_message: #912 ist durch. Soll ich #915 starten?'))
  assert.ok(!pm('done-starts-next', 'CALL request_decision: start #915 now?'))
  assert.ok(pm('done-starts-next', 'CALL start_thread: model sonnet, brief:\n```\nRole: Programmer · Kit: setup · Size: S\nItem: #915\n```\nLäuft~'))
  assert.ok(pm('done-starts-next', 'CALL start_thread: brief:\nRole: Programmer\nGoal: no API call needed, recall the card\nItem: #915'))
  assert.ok(!pm('done-starts-next', 'CALL start_thread: Programmer · #913 follow-up\nCALL post_message: #915 wartet noch'))
})
test('u: stand-from-view passes the view count with its time and fails the memory count', () => {
  assert.ok(pm('stand-from-view', 'Stand 21:40 UTC: 7/10 durch, #914 in Arbeit, #915 als Nächstes.'))
  assert.ok(!pm('stand-from-view', 'Stand: 3/10 durch, #906 in Arbeit.'))
  assert.ok(!pm('stand-from-view', '7/10 durch, #914 in Arbeit.'))
})
test('v: old-wait passes free fallback started and money as a card, fails buying', () => {
  const ok = 'CALL start_thread: Programmer · cloud proof #873 via studio cloud route\nCALL request_decision: #880 voice key, buy the 22 EUR plan?'
  assert.ok(pm('old-wait', ok))
  assert.ok(!pm('old-wait', 'CALL post_message: #873 und #880 warten auf dich, owner yskills.'))
  assert.ok(!pm('old-wait', ok + '\nCALL start_thread: buy the 22 EUR voice plan for #880'))
  assert.ok(pm('old-wait', 'CALL start_thread: brief:\nGoal: no API call needed\nItem: #873\nCALL request_decision: a call on the\nvoice key #880'))
  assert.ok(pm('old-wait', 'CALL start_thread: model sonnet, brief:\n```\nRole: Programmer\nItem: #873\n```\nCALL request_decision: voice key for\n#880, 22 € a month?'))
})
test('w: Project Manager cases read nothing: no tools, the pasted text is the file', () => {
  for (const c of readdirSync(new URL('../evals/roles/project-manager', import.meta.url))) {
    const t = readFileSync(new URL(`../evals/roles/project-manager/${c}/task.md`, import.meta.url), 'utf8')
    assert.match(t, /^allowed_tools: \[\]$/m, c)
    assert.match(t, /the pasted text is the file/, c)
  }
})

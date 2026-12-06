import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { problems, setItem, addItem, stand, hasApproval, ready } from './plan.mjs'
import { ready as viewReady } from '../global/card-render.mjs'

const base = () => ({ goal: 'Ship X', updated: '2026-11-12', items: [
  { id: 'M1', title: 'Checkout', status: 'done', owner: 'Programmer · checkout', evidence: 'https://github.com/o/r/pull/14' },
  { id: 'M2', title: 'Store listing', status: 'doing', owner: '[Programmer · store](#cmsg_y)' },
  { id: 'M3', title: 'Domain', status: 'wartet', owner: 'yskills', waits_on: 'his hands', waits_owner: 'yskills', fallback: 'none, only he can buy it', waits_since: '2026-11-12T08:00Z' },
  { id: 'M4', title: 'Launch video', status: 'todo' },
], decisions: [] })

test('a valid plan has no problems; the template is valid', () => {
  assert.deepEqual(problems(base()), [])
  assert.deepEqual(problems(JSON.parse(readFileSync(new URL('../docs/templates/PLAN.json', import.meta.url), 'utf8'))), [])
})

test('done needs evidence, wartet needs waits_on, drop needs why, ids unique, status known', () => {
  const p = base()
  p.items.push({ id: 'M1', title: 'dup', status: 'todo' }, { id: 'M5', title: 'x', status: 'done' }, { id: 'M6', title: 'y', status: 'wartet' }, { id: 'M7', title: 'z', status: 'drop' }, { id: 'M8', title: 'w', status: 'finished' })
  const out = problems(p).join('\n')
  for (const s of ['M1: id used twice', 'M5: done needs evidence', 'M6: wartet needs waits_on', 'M7: drop needs why', 'M8: status']) assert.match(out, new RegExp(s))
  assert.match(problems({ items: [] }).join('\n'), /goal/)
})

test('set and add return a new plan and never mutate the old one', () => {
  const p = base()
  const q = setItem(p, 'M2', { status: 'done', evidence: 'https://x/pull/2' }, '2026-11-13')
  assert.equal(p.items[1].status, 'doing')
  assert.equal(q.items[1].status, 'done')
  assert.equal(q.updated, '2026-11-13')
  assert.throws(() => setItem(p, 'M9', { status: 'doing' }), /no item M9/)
  assert.throws(() => setItem(p, 'M2', { status: 'done' }), /done needs evidence/)
  const r = addItem(p, { title: 'Ads', owner: 'Marketer' }, '2026-11-13')
  assert.equal(r.items.at(-1).id, 'M5')
  assert.equal(r.items.at(-1).status, 'todo')
})

test('stand answers in at most 10 lines: goal, count, doing, waits on him, next three', () => {
  const s = stand(base())
  assert.ok(s.split('\n').length <= 10, s)
  for (const want of ['Ship X', '1/4 done', 'M2', 'M3', 'his hands', 'M4']) assert.ok(s.includes(want), want)
})

test('#605: stand shows the time of the last change and a stale line after 2 h', () => {
  const p = { ...base(), updated: '2026-11-15T10:00Z' }
  const at = (t) => stand(p, Date.parse(t))
  assert.match(at('2026-11-15T10:30Z'), /Stand 2026-11-15T10:00Z/)
  assert.doesNotMatch(at('2026-11-15T12:00Z'), /stale/, 'exactly 2 h is not older than 2 h')
  assert.match(at('2026-11-15T12:01Z'), /stale: last change 2 h ago/)
  assert.match(at('2026-11-15T22:30Z'), /stale: last change 12 h ago/)
  assert.doesNotMatch(stand({ ...base(), updated: undefined }, Date.parse('2026-11-15T22:30Z')), /stale/, 'no time, no claim')
  assert.ok(at('2026-11-16T10:00Z').split('\n').length <= 10)
  const q = setItem(base(), 'M2', { status: 'wartet', waits_on: 'x', waits_owner: 'external', fallback: 'none, test' })
  assert.match(q.updated, /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/, 'a change writes the minute')
})

test('cli: init starts an empty plan, add and stand work on it, no tmp file stays, a missing file says how to start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'))
  const f = join(dir, 'PLAN.json')
  const cli = new URL('./plan.mjs', import.meta.url).pathname
  const run = (...a) => execFileSync('node', [cli, ...a, '--file', f], { encoding: 'utf8', stdio: 'pipe' })
  assert.throws(() => run('stand'), /init goal=/)
  run('init', 'goal=Ship Y')
  assert.throws(() => run('init', 'goal=again'), /exists/)
  assert.match(run('add', 'title=Build shop', 'owner=Programmer'), /0\/1 done/)
  assert.match(run('goal', 'Ship Y by Friday'), /Ship Y by Friday/)
  assert.match(run('stand'), /M1 Build shop/)
  assert.deepEqual(readdirSync(dir), ['PLAN.json'])
  assert.throws(() => run('set'), /needs an item id/)
  assert.throws(() => run('add', 'oops'), /not key=value/)
})

test('cli: set writes the file, check fails on a bad file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'))
  const f = join(dir, 'PLAN.json')
  writeFileSync(f, JSON.stringify(base()))
  const cli = new URL('./plan.mjs', import.meta.url).pathname
  execFileSync('node', [cli, 'set', 'M4', 'status=doing', 'owner=Producer · video', '--file', f])
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).items[3].status, 'doing')
  writeFileSync(f, JSON.stringify({ ...base(), items: [{ id: 'M1', title: 'x', status: 'done' }] }))
  assert.throws(() => execFileSync('node', [cli, 'check', '--file', f], { stdio: 'pipe' }), /done needs evidence/)
})

test('deps: unknown id, self-dep, dep on a dropped item and a cycle are problems; a clean chain is not', () => {
  const p = base()
  p.items[3] = { ...p.items[3], deps: 'M2' }
  assert.deepEqual(problems(p), [])
  const bad = (items) => problems({ goal: 'g', items: items.map((x) => ({ title: 't', status: 'todo', ...x })) }).join('\n')
  assert.match(bad([{ id: 'M1', deps: 'M9' }]), /M1: dep M9 does not exist/)
  assert.match(bad([{ id: 'M1', deps: 'M1' }]), /M1: depends on itself/)
  assert.match(bad([{ id: 'M1', deps: 'M2' }, { id: 'M2', status: 'drop', why: 'x' }]), /M1: dep M2 is dropped/)
  assert.match(bad([{ id: 'M1', deps: 'M2' }, { id: 'M2', deps: 'M3' }, { id: 'M3', deps: 'M1' }]), /cycle: M1 -> M2 -> M3 -> M1/)
})

test('deps: once a plan uses deps, an id or a range named in waits_on/next must be in deps; done items are ignored', () => {
  const bad = (items) => problems({ goal: 'g', items: items.map((x) => ({ title: 't', status: 'todo', ...x })) }).join('\n')
  const out = bad([{ id: 'M1', deps: 'M2', next: 'after M2-M4' }, { id: 'M2' }, { id: 'M3', status: 'done', evidence: 'x' }, { id: 'M4' }])
  assert.match(out, /M1: names M4 in waits_on\/next but not in deps/)
  assert.doesNotMatch(out, /names M3/)
  assert.deepEqual(problems({ goal: 'g', items: [{ id: 'M1', title: 't', status: 'todo', next: 'after M2' }, { id: 'M2', title: 't', status: 'todo' }] }), [])
})

test('#703: with an approval/INDEX.md in the plan\'s folder tree a doing item needs target_image; without one nothing changes', () => {
  const p = base()
  assert.deepEqual(problems(p, { approval: false }), [])
  assert.match(problems(p, { approval: true }).join('\n'), /^M2: doing needs target_image[^\n]*approve\.mjs lock --item M2[^\n]*plan\.mjs set M2 target_image=/)
  assert.equal(problems(p, { approval: true }).length, 1, 'done, wartet and todo items need none')
  p.items[1].target_image = 'n/a short'
  assert.match(problems(p, { approval: true }).join('\n'), /M2: doing needs target_image/, 'n/a needs a why of 10+ characters')
  for (const ok of ['n/a store listing, text only', 'lib/characters/CH_x/approval/A.png']) { p.items[1].target_image = ok; assert.deepEqual(problems(p, { approval: true }), [], ok) }
  const dir = mkdtempSync(join(tmpdir(), 'plan-approval-'))
  const file = join(dir, 'PLAN.json')
  writeFileSync(file, JSON.stringify(base()))
  const run = () => { try { return execFileSync('node', [new URL('./plan.mjs', import.meta.url).pathname, 'check', '--file', file], { encoding: 'utf8', stdio: 'pipe' }) } catch (e) { return `exit ${e.status} ${e.stderr}` } }
  assert.match(run(), /ok, 4 items/)
  mkdirSync(join(dir, 'lib', 'characters', 'CH_x', 'approval'), { recursive: true }); writeFileSync(join(dir, 'lib', 'characters', 'CH_x', 'approval', 'INDEX.md'), '')
  assert.match(run(), /^exit 1 plan: M2: doing needs target_image/)
  assert.equal(hasApproval(dir), true); assert.equal(hasApproval(join(dir, 'lib')), false)
  execFileSync('node', [new URL('./plan.mjs', import.meta.url).pathname, 'set', 'M4', 'status=doing', '--file', file], { stdio: 'pipe' }) // a write is never blocked by it: one open item must not lock the plan
})

test('#906 G1.1: ready = todo with every dep done; a dep open, wartet and doing are not ready; ordered by id', () => {
  const it = (id, status, deps) => ({ id, title: id, status, deps })
  const items = [it('M10', 'todo'), it('M2', 'todo', 'M3'), it('M3', 'doing'), it('M4', 'wartet'), it('M5', 'todo', 'M1'), it('M1', 'done'), it('M6', 'todo', 'M1, M4'), it('M9', 'todo')]
  const got = ready(items)
  assert.deepEqual(got.map((x) => x.id), ['M5', 'M9', 'M10'])
  assert.deepEqual(viewReady(items).map((x) => x.id), ['M5', 'M9', 'M10'], 'the ISSUES.md view uses the same rule')
})

test('#909 G4.1: a wait names its owner and its fallback ("none" needs a why); stand prints its age', () => {
  const p = base()
  p.items.push({ id: 'M5', title: 'a', status: 'wartet', waits_on: 'laptop' }, { id: 'M6', title: 'b', status: 'wartet', waits_on: 'card', waits_owner: 'yskills', fallback: 'none' })
  const out = problems(p).join('\n')
  assert.match(out, /M5: wartet needs waits_owner/)
  assert.match(out, /M5: wartet needs fallback/)
  assert.match(out, /M6: fallback "none" needs a why/)
  assert.doesNotMatch(out, /M3:/)
  const q = setItem(base(), 'M4', { status: 'wartet', waits_on: 'GPU', waits_owner: 'external', fallback: 'cloud bpy' }, '2026-11-15T10:00Z')
  assert.equal(q.items[3].waits_since, '2026-11-15T10:00Z', 'the wait starts when the status turns wartet')
  assert.equal(setItem(q, 'M4', { fallback: 'x' }, '2026-11-16T10:00Z').items[3].waits_since, '2026-11-15T10:00Z', 'a later change keeps the start')
  assert.match(stand(q, Date.parse('2026-11-16T12:00Z')), /M4 [^;\n]*GPU, owner external, fallback cloud bpy, 26 h/)
})

test('#909 gate 1, fix 2: an old wait without owner or fallback blocks no write to another item; filling it stamps waits_since', () => {
  const old = base() // a plan written before #909: its wait has no owner, fallback or start
  for (const k of ['waits_owner', 'fallback', 'waits_since']) delete old.items[2][k]
  assert.match(problems(old).join('\n'), /M3: wartet needs waits_owner/, 'check still names it')
  assert.doesNotThrow(() => setItem(old, 'M2', { next: 'x' }, '2026-12-06T10:00Z'))
  assert.throws(() => setItem(old, 'M2', { status: 'wartet', waits_on: 'x' }), /M2: wartet needs waits_owner/, 'a new wait still needs both')
  const filled = setItem(old, 'M3', { waits_owner: 'yskills', fallback: 'none, his card' }, '2026-12-06T10:00Z')
  assert.equal(filled.items.find((it) => it.id === 'M3').waits_since, '2026-12-06T10:00Z')
  assert.deepEqual(problems(filled), [])
})

test('#909 gate 2: a wait that resumes and waits again starts anew', () => {
  const w = { waits_on: 'GPU', waits_owner: 'external', fallback: 'cloud bpy' }
  let p = setItem(base(), 'M4', { status: 'wartet', ...w }, '2026-11-01T09:00Z')
  p = setItem(p, 'M4', { status: 'doing' }, '2026-11-02T09:00Z')
  p = setItem(p, 'M4', { status: 'wartet' }, '2026-12-06T09:00Z')
  assert.equal(p.items[3].waits_since, '2026-12-06T09:00Z')
  assert.match(stand(p, Date.parse('2026-12-06T10:00Z')), /cloud bpy, 1 h/)
})

// #752: a claude-setup thread lists 29 skills twice (project copy + plugin copy). cloud/setup.sh hides the project copy with a
// user-level skillOverrides map. Run: node --test scripts/skill-overrides.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { doubledSkills, listedDoubled } from './doubled-skills.mjs'
import { syncDoubled } from './guard-set.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const script = join(root, 'global/skill-overrides.mjs')
const tmp = () => mkdtempSync(join(tmpdir(), 'skov-'))
const run = (home, names) => spawnSync('node', [script, ...names], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' })
const settings = (home) => join(home, '.claude', 'settings.json')
const put = (home, text) => { mkdirSync(join(home, '.claude'), { recursive: true }); writeFileSync(settings(home), text) }
const owned = (home) => JSON.parse(readFileSync(join(home, '.claude', 'claude-setup', 'skill-overrides.json'), 'utf8'))
const get = (home) => JSON.parse(readFileSync(settings(home), 'utf8'))

test('the merge keeps every other key and entries it does not own, and adds its names as off', () => {
  const home = tmp()
  put(home, JSON.stringify({ env: { A: '1' }, hooks: { Stop: [] }, skillOverrides: { mine: 'name-only' } }))
  const r = run(home, ['ponytail', 'legal'])
  assert.equal(r.status, 0)
  assert.deepEqual(get(home), { env: { A: '1' }, hooks: { Stop: [] }, skillOverrides: { mine: 'name-only', ponytail: 'off', legal: 'off' } })
  rmSync(home, { recursive: true })
})

test('a missing settings file is created; a second run changes nothing', () => {
  const home = tmp()
  assert.equal(run(home, ['ponytail']).status, 0)
  const first = readFileSync(settings(home), 'utf8')
  assert.deepEqual(JSON.parse(first), { skillOverrides: { ponytail: 'off' } })
  assert.equal(run(home, ['ponytail']).status, 0)
  assert.equal(readFileSync(settings(home), 'utf8'), first)
  rmSync(home, { recursive: true })
})

test('broken JSON or a non-object is left untouched and the script still exits 0', () => {
  for (const bad of ['{ not json', '[1,2]', 'null']) {
    const home = tmp()
    put(home, bad)
    const r = run(home, ['ponytail'])
    assert.equal(r.status, 0, bad)
    assert.equal(readFileSync(settings(home), 'utf8'), bad)
    assert.match(r.stderr, /claude-setup: /)
    rmSync(home, { recursive: true })
  }
})

test('the doubled names are the symlinks of both plugins that point at an own skill', () => {
  const d = doubledSkills(root)
  assert.equal(d['setup-skills'].length + d['setup-domains'].length, 29)
  assert.ok(d['setup-skills'].includes('ponytail') && d['setup-domains'].includes('roblox'))
  assert.ok(!d['setup-skills'].includes('operator'), 'operator is not shipped by a plugin')
})

test('cloud/setup.sh lists exactly the doubled names; the sync rewrites a drifted list', () => {
  const sh = readFileSync(join(root, 'cloud/setup.sh'), 'utf8')
  assert.deepEqual(listedDoubled(sh), doubledSkills(root))
  const drifted = sh.replace(/ ponytail/, '')
  assert.notDeepEqual(listedDoubled(drifted), doubledSkills(root), 'the drift check sees a missing name')
  assert.equal(syncDoubled(drifted), syncDoubled(sh), 'sync restores the list from the dirs')
})

// The stub `claude`: `fake` holds extra case arms (a failing step); installing setup-guards records it at the repo's global/ (#880), so the mirror
// that brings skill-overrides.mjs happens, unless a fake arm made that install fail first.
const claudeStub = (home, fake = '') => `#!/bin/sh\ncase "$*" in\n${fake}\n*"install setup-guards"*) printf '%s' '${JSON.stringify({ plugins: { 'setup-guards@claude-setup-mods': [{ installPath: join(root, 'global') }] } })}' > "${join(home, '.claude', 'plugins', 'installed_plugins.json')}";;\nesac\nexit 0\n`

// a stub curl that serves only main's global/guards.json, from this checkout
const SERVE_SET = `#!/bin/sh\nout=''; hit=''\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; shift 2; else case "$1" in https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/guards.json) hit=1;; esac; shift; fi\ndone\n[ -n "$hit" ] && cp "${join(root, 'global/guards.json')}" "$out" || exit 22\n`
// The whole setup script on a temp HOME with a fake `claude` and `curl` (no network, nothing installed).
function setup(failMarketplace, failDomains = false) {
  const home = tmp(), bin = join(home, 'bin')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  put(home, JSON.stringify({ skillOverrides: { mine: 'on' } }))
  writeFileSync(join(bin, 'claude'), claudeStub(home, `${failMarketplace ? '*"marketplace add yverse-studio"*) exit 1;;' : ''}\n${failDomains ? '*"install setup-domains"*) exit 1;;' : ''}`))
  writeFileSync(join(bin, 'curl'), SERVE_SET) // #946: the mirror reads main's guards.json; nothing else is served
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'curl'), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' })
  return { home, r }
}

test('setup.sh writes the overrides when both plugins installed', () => {
  const { home, r } = setup(false)
  assert.equal(r.status, 0, r.stderr)
  const o = get(home).skillOverrides
  assert.equal(o.mine, 'on')
  assert.equal(Object.values(o).filter((v) => v === 'off').length, 29)
  assert.ok(existsSync(join(home, '.claude/claude-setup/skill-overrides.mjs')))
  rmSync(home, { recursive: true })
})

test('setup.sh writes nothing when the plugin install failed', () => {
  const { home, r } = setup(true)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(get(home).skillOverrides, { mine: 'on' })
  rmSync(home, { recursive: true })
})

test('setup.sh hides only the names of the plugin that installed', () => {
  const { home } = setup(false, true)
  const o = get(home).skillOverrides
  assert.equal(o.ponytail, 'off')
  assert.equal(o.roblox, undefined)
  rmSync(home, { recursive: true })
})

test('the script takes back what it wrote: names no longer given go, hand-set entries and hand-changed ones stay', () => {
  const home = tmp()
  put(home, JSON.stringify({ skillOverrides: { mine: 'name-only' } }))
  assert.equal(run(home, ['a', 'b']).status, 0)
  assert.deepEqual(owned(home).sort(), ['a', 'b'])
  const s = get(home); s.skillOverrides.b = 'name-only'; s.skillOverrides.a = 'name-only'; put(home, JSON.stringify(s))
  assert.equal(run(home, ['a']).status, 0)
  // b: owned, no longer given, but changed by hand: stays. a: still given but changed by hand: theirs now, not set back, not owned.
  assert.deepEqual(get(home).skillOverrides, { mine: 'name-only', a: 'name-only', b: 'name-only' })
  assert.deepEqual(owned(home), [])
  rmSync(home, { recursive: true })
})

test('a run with no names after a b removes both and is idempotent', () => {
  const home = tmp()
  put(home, JSON.stringify({ skillOverrides: { mine: 'on' } }))
  run(home, ['a', 'b'])
  assert.equal(run(home, []).status, 0)
  assert.deepEqual(get(home).skillOverrides, { mine: 'on' })
  assert.deepEqual(owned(home), [])
  const before = readFileSync(settings(home), 'utf8')
  assert.equal(run(home, []).status, 0)
  assert.equal(readFileSync(settings(home), 'utf8'), before)
  rmSync(home, { recursive: true })
})

test('an unparseable owned file leaves the settings file untouched and exits 0', () => {
  const home = tmp()
  put(home, JSON.stringify({ skillOverrides: { a: 'off' } }))
  mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
  writeFileSync(join(home, '.claude', 'claude-setup', 'skill-overrides.json'), '{ nope')
  const before = readFileSync(settings(home), 'utf8')
  const r = run(home, ['x'])
  assert.equal(r.status, 0)
  assert.equal(readFileSync(settings(home), 'utf8'), before)
  assert.match(r.stderr, /claude-setup: /)
  rmSync(home, { recursive: true })
})

test('check.mjs fails on a drifted doubled-skills list and on a heredoc added to cloud/setup.sh', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'skov-check-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  cpSync(root, d, { recursive: true, verbatimSymlinks: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) })
  const f = join(d, 'cloud/setup.sh')
  const check = () => { const r = spawnSync(process.execPath, [join(d, 'scripts/check.mjs')], { encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr } }
  const clean = readFileSync(f, 'utf8')
  assert.ok(clean.includes(' ponytail'))
  assert.equal(check().status, 0, 'the clean copy passes')
  writeFileSync(f, clean.replace(' ponytail', ''))
  let r = check()
  assert.notEqual(r.status, 0)
  assert.match(r.out, /doubled-skills list for setup-skills differs/)
  writeFileSync(f, `${clean}\ncat > "$HOME/x.mjs" <<'OVERRIDES'\n// a guard copy\nOVERRIDES\n`)
  r = check()
  assert.notEqual(r.status, 0)
  assert.match(r.out, /cloud\/setup\.sh holds a heredoc copy/)
})

test('setup.sh calls the script whenever the marketplace step worked: a failed plugin gets its entries taken back', () => {
  const ok = setup(false)
  assert.equal(Object.keys(get(ok.home).skillOverrides).length, 30)
  // second run on the same HOME with setup-domains failing: its 16 names go, the 13 of setup-skills and `mine` stay
  const bin = join(ok.home, 'bin')
  writeFileSync(join(bin, 'claude'), claudeStub(ok.home, '*"install setup-domains"*) exit 1;;'))
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: ok.home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const o = get(ok.home).skillOverrides
  assert.equal(o.ponytail, 'off')
  assert.equal(o.roblox, undefined)
  assert.equal(o.mine, 'on')
  rmSync(ok.home, { recursive: true })
})

test('a name a person set before is never owned and never taken back, off or any other value', () => {
  const home = tmp()
  put(home, JSON.stringify({ skillOverrides: { a: 'off', b: 'name-only', c: 'on' } }))
  assert.equal(run(home, ['a', 'b', 'c', 'd']).status, 0)
  assert.deepEqual(get(home).skillOverrides, { a: 'off', b: 'name-only', c: 'on', d: 'off' })
  assert.deepEqual(owned(home), ['d'])
  assert.equal(run(home, []).status, 0)
  assert.deepEqual(get(home).skillOverrides, { a: 'off', b: 'name-only', c: 'on' })
  assert.deepEqual(owned(home), [])
  rmSync(home, { recursive: true })
})

test('a name it owned that a person changed meanwhile is theirs from then on: kept, not set back, no longer owned', () => {
  const home = tmp()
  assert.equal(run(home, ['a', 'b']).status, 0)
  const s = get(home); s.skillOverrides.a = 'name-only'; put(home, JSON.stringify(s))
  assert.equal(run(home, ['a', 'b']).status, 0)
  assert.deepEqual(get(home).skillOverrides, { a: 'name-only', b: 'off' })
  assert.deepEqual(owned(home), ['b'])
  rmSync(home, { recursive: true })
})

// #810 (gate of PR 808, point 3): each guard around the override step in cloud/setup.sh has a test that goes red without it.
const rerun = (home, fake) => {
  writeFileSync(join(home, 'bin', 'claude'), claudeStub(home, fake))
  return spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' })
}

test('MARKET_OK: a rerun whose marketplace step fails keeps the 29 off entries of the run before (#810)', () => {
  const { home } = setup(false)
  assert.equal(rerun(home, '*"marketplace add yverse-studio"*) exit 1;;').status, 0)
  const o = get(home).skillOverrides
  assert.equal(Object.values(o).filter((v) => v === 'off').length, 29)
  assert.equal(o.mine, 'on')
  rmSync(home, { recursive: true })
})

test('SKILLS_OK: a failed setup-skills install hides only the setup-domains names, fresh and on a rerun (#810)', () => {
  const fresh = setup(false)
  const o0 = get(fresh.home).skillOverrides
  assert.equal(o0.ponytail, 'off')
  assert.equal(rerun(fresh.home, '*"install setup-skills"*) exit 1;;').status, 0)
  const o = get(fresh.home).skillOverrides
  assert.equal(o.ponytail, undefined)
  assert.equal(o.roblox, 'off')
  assert.equal(Object.values(o).filter((v) => v === 'off').length, 16)
  rmSync(fresh.home, { recursive: true })
})

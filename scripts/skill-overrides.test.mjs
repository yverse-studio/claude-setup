// #752: a claude-setup thread lists 28 skills twice (project copy + plugin copy). cloud/setup.sh hides the project copy with a
// user-level skillOverrides map. Run: node --test scripts/skill-overrides.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { doubledSkills, listedDoubled } from './doubled-skills.mjs'
import { sync } from './sync-cloud-setup.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const script = join(root, 'global/skill-overrides.mjs')
const tmp = () => mkdtempSync(join(tmpdir(), 'skov-'))
const run = (home, names) => spawnSync('node', [script, ...names], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' })
const settings = (home) => join(home, '.claude', 'settings.json')
const put = (home, text) => { mkdirSync(join(home, '.claude'), { recursive: true }); writeFileSync(settings(home), text) }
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
  assert.equal(d['setup-skills'].length + d['setup-domains'].length, 28)
  assert.ok(d['setup-skills'].includes('ponytail') && d['setup-domains'].includes('roblox'))
  assert.ok(!d['setup-skills'].includes('operator'), 'operator is not shipped by a plugin')
})

test('cloud/setup.sh lists exactly the doubled names; the sync rewrites a drifted list', () => {
  const sh = readFileSync(join(root, 'cloud/setup.sh'), 'utf8')
  assert.deepEqual(listedDoubled(sh), doubledSkills(root))
  const drifted = sh.replace(/ ponytail/, '')
  assert.notDeepEqual(listedDoubled(drifted), doubledSkills(root), 'the drift check sees a missing name')
  assert.equal(sync(drifted), sync(sh), 'sync restores the list from the dirs')
})

// The whole setup script on a temp HOME with a fake `claude` and `curl` (no network, nothing installed).
function setup(failMarketplace, failDomains = false) {
  const home = tmp(), bin = join(home, 'bin')
  mkdirSync(bin)
  put(home, JSON.stringify({ skillOverrides: { mine: 'on' } }))
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncase "$*" in\n${failMarketplace ? '*"marketplace add yverse-studio"*) exit 1;;' : ''}\n${failDomains ? '*"install setup-domains"*) exit 1;;' : ''}\nesac\nexit 0\n`)
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'curl'), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' })
  return { home, r }
}

test('setup.sh writes the overrides when both plugins installed', () => {
  const { home, r } = setup(false)
  assert.equal(r.status, 0, r.stderr)
  const o = get(home).skillOverrides
  assert.equal(o.mine, 'on')
  assert.equal(Object.values(o).filter((v) => v === 'off').length, 28)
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

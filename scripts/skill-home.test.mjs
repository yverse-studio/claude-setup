// #881: every own skill has one physical home, mods/<plugin>/skills/<name>, so a thread lists it once (the plugin copy) with no
// skillOverrides switching a second copy off. Run: node --test scripts/skill-home.test.mjs
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const ls = (d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)) : [])
const PLUGINS = ['setup-skills', 'setup-domains']

test('own skills live only in mods/<plugin>/skills, as real folders', () => {
  const repo = new Set(ls('.claude/skills'))
  for (const p of PLUGINS) {
    const names = ls(`mods/${p}/skills`)
    assert.ok(names.length > 5, `mods/${p}/skills holds the plugin's skills`)
    for (const n of names) {
      const dir = join(root, 'mods', p, 'skills', n)
      assert.ok(!lstatSync(dir).isSymbolicLink() && lstatSync(dir).isDirectory(), `mods/${p}/skills/${n} is a folder, not a link`)
      assert.ok(existsSync(join(dir, 'SKILL.md')), `mods/${p}/skills/${n}/SKILL.md`)
      assert.ok(!repo.has(n), `${n} lives twice: .claude/skills/${n} and mods/${p}/skills/${n}`)
    }
  }
})

test('.claude/skills holds only the vendored ECC subset and the repo-only skills', () => {
  const ecc = JSON.parse(readFileSync(join(root, 'config/ecc.json'), 'utf8')).skills
  assert.deepEqual(ls('.claude/skills').filter((n) => !ecc.includes(n)).sort(), ['operator', 'scaffold'])
})

test('the skillOverrides machinery is gone', () => {
  for (const f of ['global/skill-overrides.mjs', 'scripts/doubled-skills.mjs', 'scripts/skill-overrides.test.mjs']) assert.ok(!existsSync(join(root, f)), `${f} is deleted`)
  for (const f of ['cloud/setup.sh', 'global/team-guard.mjs', 'global/guards.json', 'scripts/check.mjs', 'scripts/guard-set.mjs']) assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /skill-overrides\.mjs|doubled-skills/, f)
})

test('every Roster playbook link resolves in both guards, also the roles that live in a plugin skill (gate round 1, finding 1)', async () => {
  const { roleOf } = await import('../global/rule-guard.mjs')
  const { roleFiles } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const rows = teams.split('\n').filter((l) => /^\| [A-Z][\w ]* \(\[`[\w.-]+\.md`\]\(\.\.\//.test(l))
  assert.ok(rows.length > 30, 'the Roster rows with a playbook link')
  for (const r of rows) {
    const name = r.slice(2, r.indexOf(' ('))
    const path = roleOf(`Role: ${name} · Kit: video`, teams)?.path
    assert.ok(path && existsSync(join(root, path)), `${name}: playbook ${path}`)
  }
  const files = roleFiles(root)
  for (const f of ['mods/setup-domains/skills/video-studio/roles/producer.md', 'mods/setup-domains/skills/social-team/roles/lead.md']) assert.ok(files.includes(f), f)
})

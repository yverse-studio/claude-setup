// #419 point 3: a Windows clone (core.symlinks=false) holds a symlink as a text file with the target path.
// Run: node --test scripts/link-target.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolveLink } from './link-target.mjs'

function tree(t) {
  const d = mkdtempSync(join(tmpdir(), 'link-target-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  mkdirSync(join(d, 'src/skill'), { recursive: true })
  writeFileSync(join(d, 'src/skill/SKILL.md'), '# s')
  mkdirSync(join(d, 'mods/skills'), { recursive: true })
  return d
}

test('a real symlink and a real folder come back unchanged (the filesystem resolves them)', (t) => {
  const d = tree(t)
  try { symlinkSync('../../src/skill', join(d, 'mods/skills/real')) } catch { return t.skip('this system refuses symlinks (Windows without the right)') }
  assert.equal(resolveLink(join(d, 'mods/skills/real')), join(d, 'mods/skills/real'))
  assert.equal(resolveLink(join(d, 'src/skill')), join(d, 'src/skill'))
  assert.ok(existsSync(join(resolveLink(join(d, 'mods/skills/real')), 'SKILL.md')))
})

test('a text file holding the relative target (core.symlinks=false) resolves like the symlink', (t) => {
  const d = tree(t)
  writeFileSync(join(d, 'mods/skills/flat'), '../../src/skill')
  assert.equal(resolveLink(join(d, 'mods/skills/flat')), join(d, 'src/skill'))
})

test('a big file is no link, even when its trimmed text is an existing path', (t) => {
  const d = tree(t)
  writeFileSync(join(d, 'mods/skills/big'), `../../src/skill${' '.repeat(600)}`)
  assert.equal(resolveLink(join(d, 'mods/skills/big')), join(d, 'mods/skills/big'))
})

test('a text file that is no path to anything stays itself, so the caller reports it', (t) => {
  const d = tree(t)
  writeFileSync(join(d, 'mods/skills/junk'), 'not a link\nat all')
  writeFileSync(join(d, 'mods/skills/gone'), '../../src/nothing')
  assert.equal(resolveLink(join(d, 'mods/skills/junk')), join(d, 'mods/skills/junk'))
  assert.equal(resolveLink(join(d, 'mods/skills/gone')), join(d, 'mods/skills/gone'))
})

test('check.mjs refuses a mods skill that is a link, as a text file (core.symlinks=false) or a symlink: a skill has one home (#881)', (t) => {
  const repo = join(fileURLToPath(import.meta.url), '..', '..')
  const d = mkdtempSync(join(tmpdir(), 'link-check-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  cpSync(repo, d, { recursive: true, verbatimSymlinks: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) })
  const dir = join(d, 'mods/setup-domains/skills')
  const [name] = readdirSync(dir)
  const run = () => spawnSync(process.execPath, [join(d, 'scripts/check.mjs')], { encoding: 'utf8' })
  const ok = run()
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  cpSync(join(dir, name), join(d, '.claude/skills', name), { recursive: true })
  rmSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name), `../../../.claude/skills/${name}`)
  const text = run()
  assert.equal(text.status, 1)
  assert.match(text.stdout + text.stderr, new RegExp(`${name}: a link; the skill's one home is this folder`))
  rmSync(join(dir, name))
  try { symlinkSync(`../../../.claude/skills/${name}`, join(dir, name)) } catch { return }
  const link = run()
  assert.equal(link.status, 1)
  assert.match(link.stdout + link.stderr, new RegExp(`${name}: a link; the skill's one home is this folder`))
})

test('check.mjs refuses a skill link that leaves its plugin, and a skill folder with no SKILL.md (#958)', (t) => {
  const repo = join(fileURLToPath(import.meta.url), '..', '..')
  const d = mkdtempSync(join(tmpdir(), 'link-leaves-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  cpSync(repo, d, { recursive: true, verbatimSymlinks: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) })
  const skill = join(d, 'mods/setup-skills/skills/legal/SKILL.md')
  writeFileSync(skill, `${readFileSync(skill, 'utf8')}\n[map](../../../../docs/MAP.md)\n`)
  mkdirSync(join(d, 'mods/setup-domains/skills/empty'))
  const r = spawnSync(process.execPath, [join(d, 'scripts/check.mjs')], { encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /skills\/legal\/SKILL\.md: link \.\.\/\.\.\/\.\.\/\.\.\/docs\/MAP\.md leaves plugin setup-skills/)
  assert.match(r.stdout + r.stderr, /skills\/empty: no SKILL\.md/)
})

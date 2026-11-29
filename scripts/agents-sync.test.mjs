// global/agents-sync.sh (#750): the repo's named agents are copied to ~/.claude/agents. Run: node --test scripts/agents-sync.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, statSync, utimesSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../global/agents-sync.sh', import.meta.url))
const repo = join(fileURLToPath(import.meta.url), '..', '..')

function setup(t, files = { 'code-reviewer.md': 'reviewer v1', 'evaluator.md': 'evaluator v1' }) {
  const home = mkdtempSync(join(tmpdir(), 'agsync-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const src = join(home, '.claude/plugins/marketplaces/claude-setup-mods/.claude/agents')
  const dst = join(home, '.claude/agents'), man = join(home, '.claude/claude-setup/agents-synced.txt')
  if (files) { mkdirSync(src, { recursive: true }); for (const [n, c] of Object.entries(files)) writeFileSync(join(src, n), c) }
  const run = () => { const r = spawnSync('bash', [script], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr } }
  return { home, src, dst, man, run }
}
const names = (d) => (existsSync(d) ? readdirSync(d).sort() : [])

test('agents-sync: copies every agent file to ~/.claude/agents and writes the manifest', (t) => {
  const s = setup(t)
  const r = s.run()
  assert.equal(r.status, 0); assert.equal(r.out, '')
  assert.deepEqual(names(s.dst), ['code-reviewer.md', 'evaluator.md'])
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v1')
  assert.equal(readFileSync(s.man, 'utf8'), 'code-reviewer.md\nevaluator.md\n')
})

test('agents-sync: a second run changes nothing; a changed source file is copied again', (t) => {
  const s = setup(t)
  s.run()
  const old = new Date(2020, 0, 1)
  for (const p of [s.dst + '/code-reviewer.md', s.man]) utimesSync(p, old, old)
  assert.equal(s.run().status, 0)
  assert.equal(statSync(s.dst + '/code-reviewer.md').mtimeMs, old.getTime())
  assert.equal(statSync(s.man).mtimeMs, old.getTime())
  writeFileSync(join(s.src, 'code-reviewer.md'), 'reviewer v2')
  s.run()
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v2')
})

test('agents-sync: a source file that is gone is removed from the destination and the manifest', (t) => {
  const s = setup(t)
  s.run()
  rmSync(join(s.src, 'evaluator.md'))
  assert.equal(s.run().status, 0)
  assert.deepEqual(names(s.dst), ['code-reviewer.md'])
  assert.equal(readFileSync(s.man, 'utf8'), 'code-reviewer.md\n')
})

test('agents-sync: a person\'s own agent file is never overwritten or removed', (t) => {
  const s = setup(t)
  mkdirSync(s.dst, { recursive: true })
  writeFileSync(join(s.dst, 'code-reviewer.md'), 'mine, same name')
  writeFileSync(join(s.dst, 'my-agent.md'), 'mine, other name')
  s.run()
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'mine, same name')
  assert.equal(readFileSync(join(s.dst, 'my-agent.md'), 'utf8'), 'mine, other name')
  assert.equal(readFileSync(join(s.dst, 'evaluator.md'), 'utf8'), 'evaluator v1')
  assert.equal(readFileSync(s.man, 'utf8'), 'evaluator.md\n')
  rmSync(join(s.src, 'code-reviewer.md')); rmSync(join(s.src, 'evaluator.md')); writeFileSync(join(s.src, 'x.md'), 'x')
  s.run()
  assert.deepEqual(names(s.dst), ['code-reviewer.md', 'my-agent.md', 'x.md'])
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'mine, same name')
})

test('agents-sync: a missing or empty source leaves everything as it is and exits 0 silently', (t) => {
  const s = setup(t, null)
  mkdirSync(s.dst, { recursive: true }); writeFileSync(join(s.dst, 'my-agent.md'), 'mine')
  const r = s.run()
  assert.equal(r.status, 0); assert.equal(r.out, '')
  assert.deepEqual(names(s.dst), ['my-agent.md']); assert.equal(existsSync(s.man), false)
  const e = setup(t); e.run(); rmSync(join(e.src, 'code-reviewer.md')); rmSync(join(e.src, 'evaluator.md'))
  assert.equal(e.run().status, 0)
  assert.deepEqual(names(e.dst), ['code-reviewer.md', 'evaluator.md'])
})

test('agents-sync: a failing copy exits 0 with one line', (t) => {
  const s = setup(t)
  mkdirSync(join(s.home, '.claude'), { recursive: true }); writeFileSync(s.dst, 'a file where the folder should be')
  const r = s.run()
  assert.equal(r.status, 0)
  assert.equal(r.out.trim().split('\n').length, 1); assert.match(r.out, /agent sync failed/)
})

test('agents-sync: scripts/check.mjs fails when the heredoc in cloud/setup.sh drifts from global/agents-sync.sh', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'agsync-check-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  cpSync(repo, d, { recursive: true, verbatimSymlinks: true, filter: (x) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(x) })
  const check = () => { const r = spawnSync(process.execPath, [join(d, 'scripts/check.mjs')], { encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr } }
  assert.equal(check().status, 0, 'the clean copy passes')
  const f = join(d, 'cloud/setup.sh'), sh = readFileSync(f, 'utf8')
  assert.match(sh, /<<'AGENTSYNC'/)
  writeFileSync(f, sh.replace(/(<<'AGENTSYNC'\n)/, '$1# drift\n'))
  const r = check()
  assert.equal(r.status, 1)
  assert.match(r.out, /cloud\/setup\.sh agents sync differs from global\/agents-sync\.sh/)
})

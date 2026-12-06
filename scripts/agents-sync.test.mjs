// global/agents-sync.sh (#750): the repo's named agents are copied to ~/.claude/agents. Run: node --test scripts/agents-sync.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, lstatSync, chmodSync, readFileSync, readdirSync, existsSync, rmSync, statSync, utimesSync, cpSync } from 'node:fs'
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

test('agents-sync: scripts/check.mjs fails when cloud/setup.sh holds a heredoc copy of global/agents-sync.sh', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'agsync-check-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  cpSync(repo, d, { recursive: true, verbatimSymlinks: true, filter: (x) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(x) })
  const check = () => { const r = spawnSync(process.execPath, [join(d, 'scripts/check.mjs')], { encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr } }
  assert.equal(check().status, 0, 'the clean copy passes')
  const f = join(d, 'cloud/setup.sh'), sh = readFileSync(f, 'utf8')
  assert.doesNotMatch(sh, /<<'[A-Z]+'/, 'the script holds no heredoc')
  writeFileSync(f, `${sh}\ncat > "$HOME/.claude/claude-setup/agents-sync.sh" <<'AGENTSYNC'\n${readFileSync(script, 'utf8')}AGENTSYNC\n`)
  const r = check()
  assert.equal(r.status, 1)
  assert.match(r.out, /cloud\/setup\.sh holds a heredoc copy/)
})

test('agents-sync: a failed copy of one file does not stop the others, and the next run finishes it (#750 gate)', (t) => {
  const s = setup(t)
  const bin = join(s.home, 'bin'); mkdirSync(bin)
  writeFileSync(join(bin, 'cp'), '#!/usr/bin/env bash\ncase "$*" in *evaluator.md*) [ -f "$FAILCP" ] && exit 1 ;; esac\nexec /bin/cp "$@"\n'); chmodSync(join(bin, 'cp'), 0o755)
  const flag = join(s.home, 'failcp'); writeFileSync(flag, '')
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: s.home, FAILCP: flag }
  const r1 = spawnSync('bash', [script], { env, encoding: 'utf8' })
  assert.equal(r1.status, 0); assert.match(r1.stdout, /agent sync failed/)
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v1')
  assert.deepEqual(names(s.dst).filter((n) => !n.startsWith('.')), ['code-reviewer.md'])
  assert.equal(readFileSync(s.man, 'utf8'), 'code-reviewer.md\nevaluator.md\n')
  rmSync(flag); writeFileSync(join(s.src, 'code-reviewer.md'), 'reviewer v2')
  const r2 = spawnSync('bash', [script], { env, encoding: 'utf8' })
  assert.equal(r2.status, 0); assert.equal(r2.stdout, '')
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v2')
  assert.equal(readFileSync(join(s.dst, 'evaluator.md'), 'utf8'), 'evaluator v1')
  assert.deepEqual(names(s.dst), ['code-reviewer.md', 'evaluator.md'])
})

test('agents-sync: a run killed after the copies and before the final manifest does not orphan files (#750 gate)', (t) => {
  const s = setup(t)
  s.run()
  // The claim step wrote this manifest before copying; the kill left it as it was.
  writeFileSync(s.man, 'code-reviewer.md\nevaluator.md\nextra-claim.md\n')
  writeFileSync(join(s.src, 'code-reviewer.md'), 'reviewer v2')
  s.run()
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v2')
  // A first run killed right after the claim: files copied or not, the names are claimed, so a later run owns them.
  const k = setup(t)
  mkdirSync(k.dst, { recursive: true }); mkdirSync(join(k.home, '.claude/claude-setup'), { recursive: true })
  writeFileSync(join(k.dst, 'code-reviewer.md'), 'half copied'); writeFileSync(k.man, 'code-reviewer.md\nevaluator.md\n')
  k.run()
  assert.equal(readFileSync(join(k.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v1')
  assert.deepEqual(names(k.dst), ['code-reviewer.md', 'evaluator.md'])
})

test('agents-sync: a manifest line that is a path or not an .md name deletes nothing (#750 gate)', (t) => {
  const s = setup(t)
  mkdirSync(s.dst, { recursive: true }); mkdirSync(join(s.home, '.claude/claude-setup'), { recursive: true })
  writeFileSync(join(s.home, 'victim'), 'keep'); writeFileSync(join(s.dst, 'notmd'), 'keep'); writeFileSync(join(s.dst, '.hidden.md'), 'keep')
  mkdirSync(join(s.dst, 'sub')); writeFileSync(join(s.dst, 'sub', 'x.md'), 'keep')
  writeFileSync(s.man, '../../victim\nnotmd\n.hidden.md\nsub/x.md\n')
  assert.equal(s.run().status, 0)
  for (const f of ['victim', '.claude/agents/notmd', '.claude/agents/.hidden.md', '.claude/agents/sub/x.md']) assert.equal(readFileSync(join(s.home, f), 'utf8'), 'keep', f)
})

test('agents-sync: a dangling symlink at the destination counts as a person\'s own file (#750 gate)', (t) => {
  const s = setup(t)
  mkdirSync(s.dst, { recursive: true })
  symlinkSync(join(s.home, 'nowhere'), join(s.dst, 'code-reviewer.md'))
  s.run()
  assert.ok(lstatSync(join(s.dst, 'code-reviewer.md')).isSymbolicLink())
  assert.equal(existsSync(join(s.home, 'nowhere')), false)
  assert.equal(readFileSync(s.man, 'utf8'), 'evaluator.md\n')
})

test('agents-sync: cloud/setup.sh runs the script from the mirror at the build, after the mirror step and after the marketplace add (#750 gate)', () => {
  const lines = readFileSync(join(repo, 'cloud/setup.sh'), 'utf8').split('\n')
  const at = (f) => lines.findIndex(f)
  const run = at((l) => /bash "\$CS\/agents-sync\.sh"/.test(l))
  const mirror = at((l) => l.includes('team-guard.mjs" mirror "$GUARDS"'))
  const market = at((l) => l.includes('claude plugin marketplace add yverse-studio/claude-setup'))
  assert.ok(run > -1 && mirror > -1 && market > -1)
  assert.ok(run > mirror && run > market)
})

test('agents-sync: a run really killed in the copy loop has claimed every name, so the next run updates the copied file (#807)', (t) => {
  const s = setup(t)
  const bin = join(s.home, 'bin'); mkdirSync(bin)
  // The stub kills the script (its parent) at the second file: the first is copied, the second never is.
  writeFileSync(join(bin, 'cp'), '#!/usr/bin/env bash\ncase "$*" in *evaluator.md*) kill -9 $PPID; exit 1;; esac\nexec /bin/cp "$@"\n'); chmodSync(join(bin, 'cp'), 0o755)
  const r1 = spawnSync('bash', [script], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: s.home }, encoding: 'utf8' })
  assert.equal(r1.signal, 'SIGKILL')
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v1')
  assert.equal(existsSync(join(s.dst, 'evaluator.md')), false)
  assert.equal(readFileSync(s.man, 'utf8'), 'code-reviewer.md\nevaluator.md\n')
  writeFileSync(join(s.src, 'code-reviewer.md'), 'reviewer v2')
  const r2 = s.run()
  assert.equal(r2.status, 0); assert.equal(r2.out, '')
  assert.equal(readFileSync(join(s.dst, 'code-reviewer.md'), 'utf8'), 'reviewer v2')
  assert.equal(readFileSync(join(s.dst, 'evaluator.md'), 'utf8'), 'evaluator v1')
})

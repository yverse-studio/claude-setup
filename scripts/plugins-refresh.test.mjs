import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../global/plugins-refresh.sh', import.meta.url))
const MAIN = 'a'.repeat(40)
const OLD = 'b'.repeat(40)

// A stub `claude` logs each call; FAIL_ON names a call that exits 1, HANG_ON one that sleeps past its timeout.
// A stub `git` prints main's commit for ls-remote, or nothing when NO_NET is set.
function run({ installed = OLD, env = {}, file } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plugref-'))
  const bin = join(dir, 'bin'), home = join(dir, 'home'), log = join(dir, 'calls.log')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash
echo "$*" >> "${log}"
[ -n "$STUBBORN" ] && { trap '' TERM; exec sleep 30; }
case "$*" in *"$HANG_ON"*) [ -n "$HANG_ON" ] && sleep 5 ;; esac
case "$*" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && exit 1 ;; esac
exit 0
`)
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\n[ -n "$GIT_HANG" ] && exec sleep 30\n[ -n "$GIT_STUBBORN" ] && { trap '' TERM; exec sleep 30; }\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  const sha = (s) => `      "gitCommitSha": "${s}"`
  const plugins = join(home, '.claude', 'plugins', 'installed_plugins.json')
  if (file !== undefined) { if (file !== null) writeFileSync(plugins, file) } else writeFileSync(plugins, `{\n  "plugins": {\n    "setup-skills@claude-setup-mods": [{\n${sha(installed)}\n    }],\n    "setup-domains@claude-setup-mods": [{\n${sha(installed)}\n    }]\n  }\n}\n`)
  const t0 = Date.now()
  const r = spawnSync('bash', [script], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT: '1', CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT: '1', ...env }, encoding: 'utf8' })
  const out = { status: r.status, stdout: r.stdout, ms: Date.now() - t0, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  rmSync(dir, { recursive: true, force: true })
  return out
}

test('plugins-refresh: a stale copy runs the marketplace update and both plugin updates, silently', () => {
  const r = run()
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, ['plugin marketplace update claude-setup-mods', 'plugin update setup-skills@claude-setup-mods', 'plugin update setup-domains@claude-setup-mods'])
  assert.equal(r.stdout, '')
})

test('plugins-refresh: both plugins already at main run no claude command', () => {
  const r = run({ installed: MAIN })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.equal(r.stdout, '')
})

test('plugins-refresh: a failing step still runs the rest, exits 0 and says so in one line', () => {
  const r = run({ env: { FAIL_ON: 'marketplace' } })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 3)
  assert.equal(r.stdout.trim().split('\n').length, 1)
  assert.match(r.stdout, /plugin refresh failed \(marketplace update\)/)
})

test('plugins-refresh: a hung step is cut at its timeout and the start goes on', () => {
  const r = run({ env: { HANG_ON: 'setup-skills' } })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 3)
  assert.match(r.stdout, /failed \(update setup-skills\)/)
  assert.ok(r.ms < 4000, `took ${r.ms} ms`)
})

test('plugins-refresh: no network skips every claude call and exits 0 with one line', () => {
  const r = run({ env: { NO_NET: '1' } })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.match(r.stdout, /skipped \(main not reachable\)/)
})

const entry = (s) => ({ gitCommitSha: s })
test('plugins-refresh: one plugin stale, the other recorded twice at main, still updates (gate F2)', () => {
  const file = JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [entry(MAIN), entry(MAIN)], 'setup-domains@claude-setup-mods': [entry(OLD)], 'x@claude-plugins-official': [entry(MAIN)] } })
  assert.equal(run({ file }).calls.length, 3)
})

test('plugins-refresh: a minified file at main counts as current', () => {
  const file = JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [entry(MAIN)], 'setup-domains@claude-setup-mods': [entry(MAIN)] } })
  assert.deepEqual(run({ file }).calls, [])
})

test('plugins-refresh: plugins not installed (no file, or one plugin absent) run nothing and say so in one line (gate F4)', () => {
  for (const file of [null, JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [entry(OLD)] } })]) {
    const r = run({ file })
    assert.equal(r.status, 0)
    assert.deepEqual(r.calls, [])
    assert.match(r.stdout, /not installed/)
    assert.equal(r.stdout.trim().split('\n').length, 1)
  }
})

test('plugins-refresh: cloud/setup.sh registers the hook on startup and resume, with a timeout above the 19 s of step caps (gate F3, F5)', () => {
  const sh = readFileSync(fileURLToPath(new URL('../cloud/setup.sh', import.meta.url)), 'utf8')
  const line = sh.split('\n').find((l) => l.includes('SessionStart.push') && l.includes('plugins-refresh.sh'))
  assert.ok(line, 'no SessionStart registration for plugins-refresh.sh')
  assert.match(line, /matcher: "startup\|resume"/)
  assert.ok(Number(line.match(/timeout: (\d+)/)[1]) >= 24) // 3+1 + 8+1 + 4+1 + 4+1 = 23 s with every kill grace
})

test('plugins-refresh: a hung git ls-remote is cut at 3 s, no claude call, one line', () => {
  const r = run({ env: { GIT_HANG: '1' } })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.match(r.stdout, /main not reachable/)
  assert.ok(r.ms < 6000, `took ${r.ms} ms`)
})

test('plugins-refresh: a step that ignores TERM is killed one second after its cap', () => {
  const r = run({ env: { STUBBORN: '1' } })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 3)
  assert.ok(r.ms < 9000, `took ${r.ms} ms`) // 3 x (1 s cap + 1 s kill)
})

test('plugins-refresh: a git that ignores TERM is killed one second after its 3 s cap', () => {
  const r = run({ env: { GIT_STUBBORN: '1' } })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.ok(r.ms < 6500, `took ${r.ms} ms`)
})

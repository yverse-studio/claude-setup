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
function run({ installed = OLD, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plugref-'))
  const bin = join(dir, 'bin'), home = join(dir, 'home'), log = join(dir, 'calls.log')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash
echo "$*" >> "${log}"
case "$*" in *"$HANG_ON"*) [ -n "$HANG_ON" ] && sleep 5 ;; esac
case "$*" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && exit 1 ;; esac
exit 0
`)
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  const sha = (s) => `      "gitCommitSha": "${s}"`
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), `{\n  "plugins": {\n    "setup-skills@claude-setup-mods": [{\n${sha(installed)}\n    }],\n    "setup-domains@claude-setup-mods": [{\n${sha(installed)}\n    }]\n  }\n}\n`)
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

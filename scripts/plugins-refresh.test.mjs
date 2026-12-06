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
case "$*" in *"$HANG_ON"*) [ -n "$HANG_ON" ] && sleep 5 ;; esac
case "$*" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && exit 1 ;; esac
exit 0
`)
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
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

test('plugins-refresh: global/hooks/hooks.json registers the hook on startup and resume, with a timeout above the 19 s of step caps (gate F3, F5)', () => {
  const hooks = JSON.parse(readFileSync(fileURLToPath(new URL('../global/hooks/hooks.json', import.meta.url)), 'utf8')).hooks
  const entry = (hooks.SessionStart ?? []).find((h) => h.hooks.some((c) => c.command.includes('plugins-refresh.sh')))
  assert.ok(entry, 'no SessionStart registration for plugins-refresh.sh')
  assert.equal(entry.matcher, 'startup|resume')
  assert.ok(entry.hooks.find((c) => c.command.includes('plugins-refresh.sh')).timeout >= 22)
})

// #750: the agent copy follows the plugins. A stub agents-sync.sh in the test HOME logs each call.
function runSync({ installed, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'plugref-sync-'))
  const bin = join(dir, 'bin'), home = join(dir, 'home'), log = join(dir, 'sync.log')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true }); mkdirSync(join(home, '.claude', 'claude-setup'))
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nexit 0\n')
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  writeFileSync(join(home, '.claude', 'claude-setup', 'agents-sync.sh'), `#!/usr/bin/env bash\necho called >> "${log}"\n`)
  const e = (s) => `{"gitCommitSha":"${s}"}`
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), `{"plugins":{"setup-skills@claude-setup-mods":[${e(installed)}],"setup-domains@claude-setup-mods":[${e(installed)}]}}`)
  const r = spawnSync('bash', [script], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8' })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0
  rmSync(dir, { recursive: true, force: true })
  return { status: r.status, stdout: r.stdout, calls }
}

test('plugins-refresh: the agent sync runs once when the plugins are current and once after an update (#750)', () => {
  for (const installed of [MAIN, OLD]) {
    const r = runSync({ installed })
    assert.equal(r.status, 0)
    assert.equal(r.calls, 1, `installed ${installed[0]}`)
    assert.equal(r.stdout, '')
  }
})

test('plugins-refresh: the agent sync also runs when main is not reachable, and not when the plugins are missing (#750)', () => {
  assert.equal(runSync({ installed: OLD, env: { NO_NET: '1' } }).calls, 1)
  const dir = mkdtempSync(join(tmpdir(), 'plugref-none-'))
  mkdirSync(join(dir, '.claude', 'claude-setup'), { recursive: true })
  writeFileSync(join(dir, '.claude', 'claude-setup', 'agents-sync.sh'), `#!/usr/bin/env bash\necho called >> "${dir}/log"\n`)
  const r = spawnSync('bash', [script], { env: { PATH: process.env.PATH, HOME: dir }, encoding: 'utf8' })
  const ran = existsSync(join(dir, 'log')); rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0); assert.equal(ran, false)
})

// #810: the project-copy overrides follow the installed plugins at every start, not only at the cache build. A test HOME with the
// real global/skill-overrides.mjs and two plugin dirs whose skills/ hold the given names.
function runOverrides({ installed = MAIN, skills = { 'setup-skills': ['ponytail'], 'setup-domains': ['roblox'] }, settings, env = {}, plugins = true, noPath = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plugref-ov-'))
  const bin = join(dir, 'bin'), home = join(dir, 'home')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true }); mkdirSync(join(home, '.claude', 'claude-setup'))
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nexit 0\n')
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  writeFileSync(join(home, '.claude', 'claude-setup', 'skill-overrides.mjs'), readFileSync(fileURLToPath(new URL('../global/skill-overrides.mjs', import.meta.url))))
  if (settings) writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify(settings.file))
  if (settings?.owned) writeFileSync(join(home, '.claude', 'claude-setup', 'skill-overrides.json'), JSON.stringify(settings.owned))
  const entries = {}
  for (const [p, names] of Object.entries(skills)) {
    const path = join(home, '.claude', 'plugins', 'cache', 'claude-setup-mods', p, 'abc')
    for (const n of names) { mkdirSync(join(path, 'skills', n), { recursive: true }); writeFileSync(join(path, 'skills', n, 'SKILL.md'), `# ${n}\n`) }
    mkdirSync(join(path, 'skills', 'no-skill-md'), { recursive: true }) // a dir with no SKILL.md is not a skill
    entries[`${p}@claude-setup-mods`] = [noPath ? { gitCommitSha: installed } : { installPath: path, gitCommitSha: installed }]
  }
  entries['other@claude-plugins-official'] = [{ installPath: join(home, 'nowhere'), gitCommitSha: MAIN }]
  if (plugins) writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: entries }))
  const cwd = join(dir, 'project') // a thread's project with its own skills/ dir: never read as a plugin's
  mkdirSync(join(cwd, 'skills', 'evil'), { recursive: true }); writeFileSync(join(cwd, 'skills', 'evil', 'SKILL.md'), '#')
  const r = spawnSync('bash', [script], { cwd, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8' })
  const f = join(home, '.claude', 'settings.json')
  const o = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).skillOverrides : undefined
  rmSync(dir, { recursive: true, force: true })
  return { status: r.status, stdout: r.stdout, o }
}

test('plugins-refresh: every start sets the names the installed plugins ship to off, current, stale or offline (#810)', () => {
  for (const env of [{}, { NO_NET: '1' }]) {
    for (const installed of [MAIN, OLD]) {
      const r = runOverrides({ installed, env })
      assert.equal(r.status, 0)
      assert.deepEqual(r.o, { ponytail: 'off', roblox: 'off' }, `${installed[0]} ${JSON.stringify(env)}`)
      if (env.NO_NET) assert.match(r.stdout, /skipped \(main not reachable\)/)
      else assert.equal(r.stdout, '')
    }
  }
})

test('plugins-refresh: a skill the plugin no longer ships gets its off entry taken back; hand-set entries stay (#810)', () => {
  const r = runOverrides({ settings: { file: { skillOverrides: { legal: 'off', ponytail: 'off', mine: 'off' } }, owned: ['legal', 'ponytail'] } })
  assert.deepEqual(r.o, { ponytail: 'off', mine: 'off', roblox: 'off' })
})

test('plugins-refresh: an entry without installPath adds no name from the working directory (#810, gate round 1 F1)', () => {
  const r = runOverrides({ noPath: true, settings: { file: { skillOverrides: { mine: 'on' } } } })
  assert.equal(r.o.evil, undefined)
  assert.deepEqual(r.o, { mine: 'on' })
})

test('plugins-refresh: plugins not installed leave the overrides alone (#810)', () => {
  const r = runOverrides({ plugins: false, settings: { file: { skillOverrides: { legal: 'off' } }, owned: ['legal'] } })
  assert.deepEqual(r.o, { legal: 'off' })
})

test('plugins-refresh: global/plugins-refresh.sh itself runs the override step (#810); cloud/setup.sh holds no copy of it', () => {
  const sh = readFileSync(fileURLToPath(new URL('../global/plugins-refresh.sh', import.meta.url)), 'utf8')
  assert.match(sh, /skill-overrides\.mjs/)
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../cloud/setup.sh', import.meta.url)), 'utf8'), /<<'PLUGREF'/)
})

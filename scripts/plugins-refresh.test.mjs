import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, lstatSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NEEDS_STUBS, runStubbed } from './test-stubs.mjs'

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
  const r = runStubbed(script, { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT: '1', CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT: '1', ...env }, encoding: 'utf8' })
  const out = { status: r.status, stdout: r.stdout, ms: Date.now() - t0, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  rmSync(dir, { recursive: true, force: true })
  return out
}

test('a script that needs stubs is never started on Windows (#1060)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stubs-')), mark = join(dir, 'ran'), sh = join(dir, 's.sh')
  writeFileSync(sh, `touch "${mark}"\n`)
  assert.throws(() => runStubbed(sh, {}, 'win32'), /not started on Windows/)
  assert.equal(existsSync(mark), false)
  if (process.platform !== 'win32') { runStubbed(sh, {}); assert.equal(existsSync(mark), true) }
  rmSync(dir, { recursive: true, force: true })
})

test('plugins-refresh: a stale copy runs the marketplace update and both plugin updates, silently', NEEDS_STUBS, () => {
  const r = run()
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, ['plugin marketplace update claude-setup-mods', 'plugin update setup-skills@claude-setup-mods', 'plugin update setup-domains@claude-setup-mods'])
  assert.equal(r.stdout, '')
})

test('plugins-refresh: both plugins already at main run no claude command', NEEDS_STUBS, () => {
  const r = run({ installed: MAIN })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.equal(r.stdout, '')
})

test('plugins-refresh: a failing step still runs the rest, exits 0 and says so in one line', NEEDS_STUBS, () => {
  const r = run({ env: { FAIL_ON: 'marketplace' } })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 3)
  assert.equal(r.stdout.trim().split('\n').length, 1)
  assert.match(r.stdout, /plugin refresh failed \(marketplace update\)/)
})

test('plugins-refresh: a hung step is cut at its timeout and the start goes on', NEEDS_STUBS, () => {
  const r = run({ env: { HANG_ON: 'setup-skills' } })
  assert.equal(r.status, 0)
  assert.equal(r.calls.length, 3)
  assert.match(r.stdout, /failed \(update setup-skills\)/)
  assert.ok(r.ms < 4000, `took ${r.ms} ms`)
})

test('plugins-refresh: no network skips every claude call and exits 0 with one line', NEEDS_STUBS, () => {
  const r = run({ env: { NO_NET: '1' } })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, [])
  assert.match(r.stdout, /skipped \(main not reachable\)/)
})

const entry = (s) => ({ gitCommitSha: s })
test('plugins-refresh: one plugin stale, the other recorded twice at main, still updates (gate F2)', NEEDS_STUBS, () => {
  const file = JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [entry(MAIN), entry(MAIN)], 'setup-domains@claude-setup-mods': [entry(OLD)], 'x@claude-plugins-official': [entry(MAIN)] } })
  assert.equal(run({ file }).calls.length, 3)
})

test('plugins-refresh: a minified file at main counts as current', NEEDS_STUBS, () => {
  const file = JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [entry(MAIN)], 'setup-domains@claude-setup-mods': [entry(MAIN)] } })
  assert.deepEqual(run({ file }).calls, [])
})

test('plugins-refresh: plugins not installed (no file, or one plugin absent) run nothing and say so in one line (gate F4)', NEEDS_STUBS, () => {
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
  const r = runStubbed(script, { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8' })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0
  rmSync(dir, { recursive: true, force: true })
  return { status: r.status, stdout: r.stdout, calls }
}

test('plugins-refresh: the agent sync runs once when the plugins are current and once after an update (#750)', NEEDS_STUBS, () => {
  for (const installed of [MAIN, OLD]) {
    const r = runSync({ installed })
    assert.equal(r.status, 0)
    assert.equal(r.calls, 1, `installed ${installed[0]}`)
    assert.equal(r.stdout, '')
  }
})

test('plugins-refresh: the agent sync also runs when main is not reachable, and not when the plugins are missing (#750)', NEEDS_STUBS, () => {
  assert.equal(runSync({ installed: OLD, env: { NO_NET: '1' } }).calls, 1)
  const dir = mkdtempSync(join(tmpdir(), 'plugref-none-'))
  mkdirSync(join(dir, '.claude', 'claude-setup'), { recursive: true })
  writeFileSync(join(dir, '.claude', 'claude-setup', 'agents-sync.sh'), `#!/usr/bin/env bash\necho called >> "${dir}/log"\n`)
  const r = runStubbed(script, { env: { PATH: process.env.PATH, HOME: dir }, encoding: 'utf8' })
  const ran = existsSync(join(dir, 'log')); rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0); assert.equal(ran, false)
})

// #881: own skills have one home, so nothing is switched off any more; a container from an older cache gets the "off" entries the retired
// skill-overrides.mjs wrote (its names in claude-setup/skill-overrides.json) taken back at the next start. A test HOME, plugins at main.
function runTakeBack({ settings, owned, env = {}, link = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'plugref-ov-'))
  const bin = join(dir, 'bin'), home = join(dir, 'home')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true }); mkdirSync(join(home, '.claude', 'claude-setup'))
  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env bash\nexit 0\n')
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash\n[ -n "$NO_NET" ] && exit 128\nprintf '${MAIN}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  const f = join(home, '.claude', 'settings.json'), real = link ? join(home, 'dotfiles.json') : f
  const text = typeof settings === 'string' ? settings : JSON.stringify(settings)
  if (settings) { writeFileSync(real, text); chmodSync(real, 0o600) }
  if (link) symlinkSync(real, f)
  const ownedFile = join(home, '.claude', 'claude-setup', 'skill-overrides.json')
  if (owned) writeFileSync(ownedFile, typeof owned === 'string' ? owned : JSON.stringify(owned))
  const oldScript = join(home, '.claude', 'claude-setup', 'skill-overrides.mjs')
  writeFileSync(oldScript, '// retired\n')
  const entries = Object.fromEntries(['setup-skills', 'setup-domains'].map((p) => [`${p}@claude-setup-mods`, [{ installPath: join(home, 'p', p), gitCommitSha: MAIN }]]))
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: entries }))
  const r = runStubbed(script, { cwd: dir, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8' })
  const after = existsSync(f) ? readFileSync(f, 'utf8') : undefined
  let s; try { s = JSON.parse(after) } catch {}
  const same = after === text, mode = existsSync(f) ? statSync(f).mode & 0o777 : null, linked = existsSync(f) && lstatSync(f).isSymbolicLink()
  const left = existsSync(ownedFile), oldLeft = existsSync(oldScript)
  rmSync(dir, { recursive: true, force: true })
  return { status: r.status, stdout: r.stdout, s, same, mode, linked, left, oldLeft }
}

test('plugins-refresh: the old overrides are taken back once, online or offline; a name a person set stays (#881)', NEEDS_STUBS, () => {
  for (const env of [{}, { NO_NET: '1' }]) {
    const r = runTakeBack({ env, settings: { env: { A: '1' }, skillOverrides: { legal: 'off', ponytail: 'off', mine: 'off', other: 'name-only' } }, owned: ['legal', 'ponytail'] })
    assert.equal(r.status, 0)
    assert.deepEqual(r.s, { env: { A: '1' }, skillOverrides: { mine: 'off', other: 'name-only' } }, JSON.stringify(env))
    assert.equal(r.left, false, 'the owned list goes')
    assert.equal(r.oldLeft, false, 'the retired script goes')
  }
  const all = runTakeBack({ settings: { skillOverrides: { legal: 'off' } }, owned: ['legal'] })
  assert.deepEqual(all.s, {}, 'an empty map goes with its last entry')
  const changed = runTakeBack({ settings: { skillOverrides: { legal: 'on' } }, owned: ['legal'] })
  assert.deepEqual(changed.s, { skillOverrides: { legal: 'on' } }, 'an owned name a person turned on since is theirs')
})

test('plugins-refresh: no owned list touches nothing; a missing settings file only drops the list (#881)', NEEDS_STUBS, () => {
  const none = runTakeBack({ settings: { skillOverrides: { legal: 'off' } } })
  assert.deepEqual(none.s, { skillOverrides: { legal: 'off' } })
  assert.equal(none.stdout, '')
  const broken = runTakeBack({ settings: { skillOverrides: { legal: 'off' } }, owned: '{ nope' })
  assert.deepEqual(broken.s, { skillOverrides: { legal: 'off' } }, 'a list that does not parse takes back nothing')
  assert.equal(broken.left, false, 'and goes, so the line does not repeat at every start')
  assert.equal(broken.stdout, '')
  const bare = runTakeBack({ owned: ['legal'] })
  assert.equal(bare.status, 0)
  assert.equal(bare.left, false)
  assert.equal(bare.stdout, '')
})

test('plugins-refresh: the take-back leaves a settings file it cannot read as it is, says so and keeps the list for the next start (#958)', NEEDS_STUBS, () => {
  const r = runTakeBack({ settings: '{ "skillOverrides": { "legal": "off" }, nope', owned: ['legal'] })
  assert.equal(r.status, 0)
  assert.equal(r.same, true, 'byte for byte the same')
  assert.equal(r.left, true)
  assert.match(r.stdout, /old skillOverrides not taken back/)
})

test('plugins-refresh: the take-back keeps the file mode and a symlink, and writes nothing when no entry is taken back (#958)', NEEDS_STUBS, () => {
  const plain = runTakeBack({ settings: { skillOverrides: { legal: 'off' } }, owned: ['legal'] })
  assert.deepEqual(plain.s, {})
  assert.equal(plain.mode, 0o600)
  const link = runTakeBack({ settings: { skillOverrides: { legal: 'off' } }, owned: ['legal'], link: true })
  assert.deepEqual([link.s, link.linked, link.mode], [{}, true, 0o600])
  const untouched = runTakeBack({ settings: '{"skillOverrides":{"legal":"on"}}\n', owned: ['legal'] })
  assert.deepEqual([untouched.same, untouched.left], [true, false])
})

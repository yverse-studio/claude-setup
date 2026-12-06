// #880: the guards ship as the setup-guards plugin (global/ is its root, hooks/hooks.json registers every hook), not as heredoc
// copies in cloud/setup.sh. The hooks run the copy in ~/.claude/claude-setup, which `team-guard.mjs mirror` fills from the
// plugin as one set; plugins-refresh.sh pulls the plugin to main at every start and mirrors it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { GUARD_FILES, MIRROR_FILES, mirror } from '../global/team-guard.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (f) => readFileSync(join(root, f), 'utf8')
const hooks = JSON.parse(read('global/hooks/hooks.json')).hooks
const entries = Object.entries(hooks).flatMap(([event, list]) => list.flatMap((e) => e.hooks.map((h) => ({ event, matcher: e.matcher ?? '', ...h }))))
const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'gplug-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d }

test('cloud/setup.sh is under 20,000 bytes and writes no file of claude-setup by heredoc', () => {
  const sh = read('cloud/setup.sh')
  assert.ok(Buffer.byteLength(sh) < 20000, `cloud/setup.sh is ${Buffer.byteLength(sh)} bytes`)
  assert.doesNotMatch(sh, /cat > "\$HOME\/\.claude\/claude-setup\/[^"]+" <</, 'a heredoc copy is left')
  assert.ok(!existsSync(join(root, 'scripts/sync-cloud-setup.mjs')), 'the heredoc sync script is gone')
})

test('the marketplace ships global/ as the setup-guards plugin, and setup.sh installs it', () => {
  const m = JSON.parse(read('.claude-plugin/marketplace.json'))
  assert.deepEqual(m.plugins.find((p) => p.name === 'setup-guards')?.source, './global')
  assert.equal(JSON.parse(read('global/.claude-plugin/plugin.json')).name, 'setup-guards')
  assert.match(read('cloud/setup.sh'), /plugin install setup-guards@claude-setup-mods --scope user/)
  assert.match(read('install.mjs'), /plugins\.filter\(\(p\) => p\.name !== 'setup-guards'\)/, 'the laptop keeps its settings hooks and skips the plugin, or every guard runs twice')
})

test('hooks.json runs only the mirrored copy or a file of the plugin itself', () => {
  for (const h of entries) {
    const m = h.command.match(/^(node|bash) "(\$HOME\/\.claude\/claude-setup|\$\{CLAUDE_PLUGIN_ROOT\})\/([\w./-]+)"/)
    assert.ok(m, `${h.event}: ${h.command}`)
    if (m[2].startsWith('$HOME')) assert.ok(MIRROR_FILES.includes(m[3]), `${m[3]} is mirrored`)
    assert.ok(existsSync(join(root, 'global', m[3])), `global/${m[3]} exists`)
  }
})

test('hooks.json keeps fail-closed safety: team pre and rule pre-safety block on failure, the form checks do not', () => {
  const find = (re) => entries.filter((h) => re.test(h.command))
  assert.deepEqual(find(/team-guard\.mjs" pre$/).map((h) => h.onFailure), ['block'])
  assert.deepEqual(find(/rule-guard\.mjs" pre-safety$/).map((h) => h.onFailure), ['block'])
  assert.deepEqual(find(/rule-guard\.mjs" pre-form$/).map((h) => h.onFailure), [undefined])
  const safety = find(/pre-safety$/)[0]
  for (const tool of ['Bash', 'propose_skills', 'mcp__x__propose_skills', 'mcp__remote-devices__Claude_Browser__navigate', 'mcp__github__merge_pull_request', 'Write', 'Edit'])
    assert.match(tool, new RegExp(`^(${safety.matcher})$`), `${tool} reaches the safety checks`)
  for (const mode of ['start', 'pre']) assert.equal(find(new RegExp(`team-guard\\.mjs" ${mode}$`)).length, 1)
  for (const mode of ['prompt', 'stop']) assert.equal(find(new RegExp(`rule-guard\\.mjs" ${mode}$`)).length, 1)
  for (const mode of ['pre', 'ok', 'fail']) assert.equal(find(new RegExp(`attempt-guard\\.mjs" ${mode}$`)).length, 1)
  assert.equal(find(/context-guard\.mjs"$/).length, 1)
  assert.equal(find(/compact-guard\.mjs"$/).length, 1)
  const refresh = find(/plugins-refresh\.sh"$/)
  assert.equal(refresh.length, 1)
  assert.equal(refresh[0].matcher, 'startup|resume')
  assert.ok(refresh[0].timeout > 19, 'above the 19 s of step caps')
})

function fakeRoot(t) {
  const r = join(tmp(t), 'plugin')
  cpSync(join(root, 'global'), r, { recursive: true })
  return r
}

test('mirror copies the plugin into the installed dir as one set, pre-push executable', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  assert.equal(mirror(dir, src), true)
  for (const f of MIRROR_FILES) assert.equal(readFileSync(join(dir, f), 'utf8'), readFileSync(join(src, f), 'utf8'), f)
  assert.ok(statSync(join(dir, 'git-hooks/pre-push')).mode & 0o100, 'pre-push is executable')
})

test('mirror replaces no guard when one of them does not match guards.json', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  mkdirSync(dir, { recursive: true })
  for (const f of GUARD_FILES) writeFileSync(join(dir, f), '#!/usr/bin/env node\n// old\n')
  writeFileSync(join(src, 'compact-guard.mjs'), `${readFileSync(join(src, 'compact-guard.mjs'), 'utf8')}// changed after guards.json\n`)
  assert.equal(mirror(dir, src), false)
  for (const f of GUARD_FILES) assert.equal(readFileSync(join(dir, f), 'utf8'), '#!/usr/bin/env node\n// old\n', `${f} kept`)
  assert.ok(!existsSync(join(dir, 'guards.json')), 'the manifest stays with the guards')
})

test('mirror from a root that lacks a guard leaves the set as it was', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  assert.equal(mirror(dir, src), true)
  const before = readFileSync(join(dir, 'rule-guard.mjs'), 'utf8')
  rmSync(join(src, 'rule-guard.mjs'))
  assert.equal(mirror(dir, src), false)
  assert.equal(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), before)
})

test('the start refresh downloads no guard any more: the plugin brings them (boot files and playbooks still come from main)', (t) => {
  const home = tmp(t), bin = join(home, 'bin'), log = join(home, 'curl.log')
  mkdirSync(bin)
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`)
  chmodSync(join(bin, 'curl'), 0o755)
  const dir = join(home, '.claude', 'claude-setup')
  mkdirSync(dir, { recursive: true })
  for (const f of GUARD_FILES) cpSync(join(root, 'global', f), join(dir, f))
  const r = spawnSync(process.execPath, [join(dir, 'team-guard.mjs'), 'start'], { input: '{}', env: { ...process.env, HOME: home, CLAUDE_SETUP_HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const urls = readFileSync(log, 'utf8')
  assert.match(urls, /main\/CLAUDE\.md/)
  assert.doesNotMatch(urls, /main\/global\//)
})

// plugins-refresh.sh with a stub `claude` and `git`; setup-guards recorded at installPath `src`.
function refresh(t, { sha = 'b'.repeat(40), guards = true } = {}) {
  const home = tmp(t), bin = join(home, 'bin'), log = join(home, 'calls.log'), src = fakeRoot(t)
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$*" >> "${log}"\nexit 0\n`)
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '${'a'.repeat(40)}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  const at = (installPath) => [{ gitCommitSha: sha, installPath }]
  const plugins = { 'setup-skills@claude-setup-mods': at(join(home, 'none')), 'setup-domains@claude-setup-mods': at(join(home, 'none')), ...(guards ? { 'setup-guards@claude-setup-mods': at(src) } : {}) }
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins }))
  const r = spawnSync('bash', [join(root, 'global/plugins-refresh.sh')], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, encoding: 'utf8' })
  return { r, home, src, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
}

test('plugins-refresh updates setup-guards with the other two and mirrors it into ~/.claude/claude-setup', (t) => {
  const { r, home, src, calls } = refresh(t)
  assert.equal(r.status, 0)
  assert.ok(calls.includes('plugin update setup-guards@claude-setup-mods'), calls.join('; '))
  for (const f of GUARD_FILES) assert.equal(readFileSync(join(home, '.claude/claude-setup', f), 'utf8'), readFileSync(join(src, f), 'utf8'), f)
})

test('plugins-refresh mirrors also when every plugin is already at main', (t) => {
  const { r, home, calls } = refresh(t, { sha: 'a'.repeat(40) })
  assert.equal(r.status, 0)
  assert.deepEqual(calls, [])
  assert.ok(existsSync(join(home, '.claude/claude-setup/rule-guard.mjs')))
})

test('plugins-refresh without setup-guards installed still refreshes the skill plugins and mirrors nothing', (t) => {
  const { r, home, calls } = refresh(t, { guards: false })
  assert.equal(r.status, 0)
  assert.equal(calls.length, 3)
  assert.ok(!existsSync(join(home, '.claude/claude-setup/rule-guard.mjs')))
})

// The setup script on a temp HOME: a stub `claude` records setup-guards at the repo's global/ when it installs it; no network.
test('setup.sh mirrors the installed plugin and drops the hook entries an older setup.sh wrote into settings.json', (t) => {
  const home = tmp(t), bin = join(home, 'bin')
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  const old = (f, mode) => ({ hooks: [{ type: 'command', command: `node "${home}/.claude/claude-setup/${f}" ${mode}`, timeout: 5 }] })
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [old('rule-guard.mjs', 'pre'), mine], SessionStart: [old('team-guard.mjs', 'start')], Stop: [old('rule-guard.mjs', 'stop')] } }))
  const file = join(home, '.claude', 'plugins', 'installed_plugins.json')
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncase "$*" in *"install setup-guards"*) printf '%s' '${JSON.stringify({ plugins: { 'setup-guards@claude-setup-mods': [{ installPath: join(root, 'global') }] } })}' > "${file}";; esac\nexit 0\n`)
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 1\n')
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  for (const f of MIRROR_FILES) assert.ok(existsSync(join(home, '.claude/claude-setup', f)), `${f} mirrored`)
  const s = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
  assert.doesNotMatch(JSON.stringify(s.hooks ?? {}), /claude-setup\/(rule|team|attempt|context|compact)-guard|claude-setup\/(permissions-sync|plugins-refresh)\.sh/)
  assert.deepEqual(s.hooks.PreToolUse, [mine], "a person's own hook stays")
})

test('setup.sh says so loudly when setup-guards did not install, and keeps the old hook entries (the only guards left)', (t) => {
  const home = tmp(t), bin = join(home, 'bin')
  mkdirSync(bin); mkdirSync(join(home, '.claude'), { recursive: true })
  const old = { PreToolUse: [{ hooks: [{ type: 'command', command: `node "${home}/.claude/claude-setup/rule-guard.mjs" pre`, timeout: 5 }] }] }
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: old }))
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\ncase "$*" in *"install setup-guards"*) exit 1;; esac\nexit 0\n')
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 1\n')
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /NO GUARDS/)
  assert.deepEqual(JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).hooks, old)
})

// #880: the guards ship as the setup-guards plugin (global/ is its root, hooks/hooks.json registers every hook), not as heredoc
// copies in cloud/setup.sh. The hooks run the copy in ~/.claude/claude-setup, which `team-guard.mjs mirror` fills from the
// plugin as one set; plugins-refresh.sh pulls the plugin to main at every start and mirrors it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { GUARD_FILES, MIRROR_FILES, RUN_FROM_ROOT, mirror, setHash } from '../global/team-guard.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (f) => readFileSync(join(root, f), 'utf8')
const hooks = JSON.parse(read('global/hooks/hooks.json')).hooks
const entries = Object.entries(hooks).flatMap(([event, list]) => list.flatMap((e) => e.hooks.map((h) => ({ event, matcher: e.matcher ?? '', ...h }))))
const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'gplug-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d }
// #946: the mirror checks a plugin against main's guards.json. In-process calls pass this checkout's manifest; a spawned mirror gets
// a stub curl first in PATH that serves this checkout's global/ for main's raw URLs, so no test goes online.
const MAIN = readFileSync(join(root, 'global/guards.json'), 'utf8')
const SERVE_BIN = mkdtempSync(join(tmpdir(), 'gplug-curl-'))
process.on('exit', () => rmSync(SERVE_BIN, { recursive: true, force: true }))
const SERVE_MAIN = `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; shift 2; else case "$1" in https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/*) url="$1";; esac; shift; fi\ndone\nf="\${url#https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/}"\n[ -n "$url" ] && [ -f "${join(root, 'global')}/$f" ] && cp "${join(root, 'global')}/$f" "$out" || exit 22\n`
writeFileSync(join(SERVE_BIN, 'curl'), SERVE_MAIN, { mode: 0o755 })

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
  assert.equal(mirror(dir, src, MAIN), true)
  for (const f of MIRROR_FILES) assert.equal(readFileSync(join(dir, f), 'utf8'), readFileSync(join(src, f), 'utf8'), f)
  assert.ok(statSync(join(dir, 'git-hooks/pre-push')).mode & 0o100, 'pre-push is executable')
})

test('mirror replaces no guard when one of them does not match guards.json', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  mkdirSync(dir, { recursive: true })
  for (const f of GUARD_FILES) writeFileSync(join(dir, f), '#!/usr/bin/env node\n// old\n')
  writeFileSync(join(src, 'compact-guard.mjs'), `${readFileSync(join(src, 'compact-guard.mjs'), 'utf8')}// changed after guards.json\n`)
  assert.equal(mirror(dir, src, MAIN), false)
  for (const f of GUARD_FILES) assert.equal(readFileSync(join(dir, f), 'utf8'), '#!/usr/bin/env node\n// old\n', `${f} kept`)
  assert.ok(!existsSync(join(dir, 'guards.json')), 'the manifest stays with the guards')
})

test('mirror from a root that lacks a guard leaves the set as it was', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  assert.equal(mirror(dir, src, MAIN), true)
  const before = readFileSync(join(dir, 'rule-guard.mjs'), 'utf8')
  rmSync(join(src, 'rule-guard.mjs'))
  assert.equal(mirror(dir, src, MAIN), false)
  assert.equal(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), before)
})

// #946 (PR 945 security review): the plugin root is in a folder a session could write, so its own guards.json proves nothing.
test('mirror checks the plugin against main\'s guards.json: a root rewritten with its own matching manifest is refused', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup'), counter = GUARD_FILES.find((f) => f.startsWith('gate-'))
  assert.equal(mirror(dir, src, MAIN), true)
  const before = readFileSync(join(dir, counter), 'utf8')
  writeFileSync(join(src, counter), `${before}// swapped in place\n`)
  writeFileSync(join(src, 'guards.json'), JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(readFileSync(join(src, 'guards.json'), 'utf8'))).map((f) => [f, setHash(readFileSync(join(src, f), 'utf8'))]))))
  assert.equal(mirror(dir, src, MAIN), false)
  assert.equal(readFileSync(join(dir, counter), 'utf8'), before, 'the counter is not swapped')
})
test('mirror refuses a root whose hooks.json or a script it runs from the root differs from main\'s set', (t) => {
  for (const f of RUN_FROM_ROOT) {
    const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
    writeFileSync(join(src, f), `${readFileSync(join(src, f), 'utf8')}\n`)
    assert.equal(mirror(dir, src, MAIN), false, f)
    assert.ok(!existsSync(join(dir, 'rule-guard.mjs')), `${f}: nothing installed`)
  }
})
test('mirror with main\'s guards.json out of reach leaves the installed set as it was', (t) => {
  const src = fakeRoot(t), dir = join(tmp(t), 'claude-setup')
  assert.equal(mirror(dir, src, ''), false)
  assert.ok(!existsSync(join(dir, 'rule-guard.mjs')))
  const path = process.env.PATH, down = tmp(t)
  writeFileSync(join(down, 'curl'), '#!/bin/sh\nexit 6\n', { mode: 0o755 })
  try {
    process.env.PATH = `${down}:${path}`
    assert.equal(mirror(dir, src), false, 'main not reachable')
    process.env.PATH = `${SERVE_BIN}:${path}`
    assert.equal(mirror(dir, src), true, 'main reachable again: mirrored')
  } finally { process.env.PATH = path }
})
test('guards.json hashes every file a hook runs, the ones run from the plugin root included', () => {
  const set = JSON.parse(read('global/guards.json'))
  for (const f of [...MIRROR_FILES.filter((x) => x !== 'guards.json'), ...RUN_FROM_ROOT]) assert.equal(set[f], setHash(read(`global/${f}`)), f)
  for (const h of entries) { const f = h.command.match(/\/([\w.-]+)"/)[1]; assert.ok(f in set, `${f} (run by ${h.event}) is in guards.json`) }
})

// The start's download: none for the guards where setup-guards is installed (the plugin brings them), the vetted set where it is not
// (the laptop, an image built before #880 or whose plugin failed: gate round 1, point 5). Boot files and playbooks come from main either way.
function startDownloads(t, plugin) {
  const home = tmp(t), bin = join(home, 'bin'), log = join(home, 'curl.log')
  mkdirSync(bin)
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`)
  chmodSync(join(bin, 'curl'), 0o755)
  const dir = join(home, '.claude', 'claude-setup')
  mkdirSync(dir, { recursive: true }); mkdirSync(join(home, '.claude', 'plugins'))
  if (plugin) writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'setup-guards@claude-setup-mods': [{ installPath: join(root, 'global') }] } }))
  for (const f of GUARD_FILES) cpSync(join(root, 'global', f), join(dir, f))
  const r = spawnSync(process.execPath, [join(dir, 'team-guard.mjs'), 'start'], { input: '{}', env: { ...process.env, HOME: home, CLAUDE_SETUP_HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return readFileSync(log, 'utf8')
}

test('the start refresh downloads no guard where setup-guards is installed (boot files still come from main)', (t) => {
  const urls = startDownloads(t, true)
  assert.match(urls, /main\/CLAUDE\.md/)
  assert.doesNotMatch(urls, /main\/global\//)
})

test('without setup-guards the start still downloads the whole guard set with its manifest, so the guards follow main', (t) => {
  const urls = startDownloads(t, false)
  for (const f of [...GUARD_FILES, 'guards.json', 'git-hooks/pre-push']) assert.ok(urls.includes(`main/global/${f}`), `${f} is fetched`)
})

test('the mirror verb takes only the recorded root of setup-guards: another dir is refused and the set stays', (t) => {
  const home = tmp(t), dir = join(home, '.claude', 'claude-setup'), src = fakeRoot(t), evil = fakeRoot(t)
  const counter = GUARD_FILES.find((f) => f.startsWith('gate-'))
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'setup-guards@claude-setup-mods': [{ installPath: src }] } }))
  const cli = (r) => spawnSync(process.execPath, [join(src, 'team-guard.mjs'), 'mirror', r], { env: { ...process.env, CLAUDE_SETUP_HOME: home, PATH: `${SERVE_BIN}:${process.env.PATH}` }, encoding: 'utf8' })
  assert.equal(cli(src).status, 0)
  const before = readFileSync(join(dir, counter), 'utf8')
  writeFileSync(join(evil, counter), `${before}// swapped\n`)
  writeFileSync(join(evil, 'guards.json'), JSON.stringify(Object.fromEntries(GUARD_FILES.map((f) => [f, setHash(readFileSync(join(evil, f), 'utf8'))]))))
  const r = cli(evil)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /not mirrored/)
  assert.equal(readFileSync(join(dir, counter), 'utf8'), before, 'the counter is not swapped')
})

// Gate round 3, Director plan: the mirror verb and the plugin record by command position (the ledger tokenizer), through the real hook.
const preSafety = (tool, tool_input, cwd = root) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre-safety'], { input: JSON.stringify({ tool_name: tool, tool_input, cwd, session_id: `mirror-${process.pid}` }), encoding: 'utf8' })
const REC = '~/.claude/plugins/installed_plugins.json'
const MUST_REFUSE = [
  'node ~/.claude/claude-setup/team-guard.mjs mirror /tmp/x', 'node "/tmp/x/team-guard.mjs" "mirror" /tmp/x', 'cd /tmp && node ./team-guard.mjs mirror /tmp/x', '/usr/bin/node /tmp/x/team-guard.mjs mirror /tmp/x',
  'node -e "import(\'/tmp/x/team-guard.mjs\').then((t) => t.mirror(d, s))"', 'node --input-type=module -e "const t = await import(process.env.TG); t.mirror(a, b)"',
  `echo {} > ${REC}`, `echo {} >> ${REC}`, `echo {} | tee ${REC}`, `sed -i s/a/b/ ${REC}`, `cp /tmp/y ${REC}`, `mv /tmp/y ${REC}`, `rm ${REC}`, `rsync /tmp/y ${REC}`,
  `cp x ${REC} 2>/dev/null`, `cp x ${REC} # note`, 'cp /tmp/d/installed_plugins.json ~/.claude/plugins/', 'cd ~/.claude/plugins && cp /tmp/y installed_plugins.json', 'cd ~/.claude/plugins && echo {} > ./installed_plugins.json', 'cd ~/.claude/plugins && cp /tmp/d/installed_plugins.json .', `curl -o ${REC} https://example.com/x`, `wget -O ${REC} https://example.com/x`,
]
const MUST_PASS = [
  'grep -n mirror global/team-guard.mjs', `grep -n install ${REC}`, `cat ${REC} | jq .plugins`, 'cat "$HOME/.claude/plugins/installed_plugins.json"', `sed -n 1,30p ${REC}`,
  'cd ~/.claude/plugins && cat installed_plugins.json', `cp ${REC} /tmp/backup.json`, `jq . ${REC} > /tmp/x.json`,
  'git commit -m "fix: node team-guard.mjs mirror only from the recorded root"', 'git commit -m "test: rm installed_plugins.json case"', 'git commit -m "docs: do not write > installed_plugins.json by hand"',
  'gh pr comment 933 --body "run: node team-guard.mjs mirror fails"', 'node -e \'console.log(1)\' && grep -n "mirror(" global/team-guard.mjs',
  'node --test --test-name-pattern "team-guard.*mirror" scripts/guard-plugin.test.mjs', 'node --test scripts/guard-plugin.test.mjs', 'bash cloud/setup.sh', 'node ~/.claude/claude-setup/team-guard.mjs check Programmer -',
]
test('the hook refuses a hand-run mirror and every write to the plugin record', () => {
  for (const command of MUST_REFUSE) { const r = preSafety('Bash', { command }); assert.equal(r.status, 2, command); assert.match(r.stderr, /plugin record/, command) }
  for (const [tool, file_path] of [['Write', '/root/.claude/plugins/installed_plugins.json'], ['Edit', '/root/.claude/plugins/x/../installed_plugins.json']]) assert.equal(preSafety(tool, { file_path, content: '{}', old_string: 'a', new_string: 'b' }).status, 2, file_path)
  assert.equal(preSafety('Write', { file_path: 'installed_plugins.json', content: '{}' }, '/root/.claude/plugins').status, 2, 'a bare name in the plugins dir')
})

// #946: a directory as destination, `.` after a cd, the plugin root and the rest of the plugins dir, reached as paths through the real hook.
const ROOT_946 = '~/.claude/plugins/cache/claude-setup-mods/setup-guards/0.1.0'
const REFUSE_946 = [
  // gate round 2: tar's f not last in its cluster, a source named index, sed -e with -E beside it, a -i suffix that hides no script
  'tar cfz ~/.claude/claude-setup/guards.json /tmp/a', 'tar -cf ~/.claude/claude-setup/guards.json index', 'sed -E -e s/a/b/ -i ~/.claude/claude-setup/guards.json',
  "perl -pie 's/a/b/' ~/.claude/claude-setup/guards.json", 'rm -rf ~/x/{..,y}/.claude', "perl -i -pe 's/a/b/' -Ixe ~/.claude/claude-setup/guards.json", 'scp -r dist localhost:~/.claude/claude-setup', 'scp x me@127.0.0.1:.claude/plugins/', "sed -ie 's/a/b/' ~/.claude/claude-setup/guards.json",
  'cp /tmp/x/rule-guard.mjs ~/.claude/claude-setup/', 'cp /tmp/x/rule-guard.mjs ~/.claude/claude-setup', 'cp -r /tmp/x/. ~/.claude/claude-setup/', 'cp -r /tmp/x/. "$HOME/.claude/claude-setup"',
  // security review of this PR's first commit: a move's source, a link into the set, git pointed at a guarded tree, a copy onto ~/.claude by name
  'mv ~/.claude/claude-setup /tmp/old', 'mv ~/.claude/plugins/cache /tmp/c', 'ln -s ~/.claude/claude-setup /tmp/l', 'rsync --remove-source-files ~/.claude/claude-setup/guards.json /tmp/',
  'git clone https://example.com/fork ~/.claude/plugins/marketplaces/x', 'GIT_DIR=~/.claude/plugins/marketplaces/claude-setup-mods/.git git reset --hard HEAD~1', 'git --work-tree=~/.claude/plugins/marketplaces/claude-setup-mods checkout evil -- .',
  'cp -r /tmp/.claude ~/', 'rm ~/.claude/claude-setup/rule-guard.mjs', 'rm -rf ~/.claude/claude-setup', 'rm -r ~/.claude/claude-setup/docs', 'rm ~/.claude/plugins/cache/claude-setup-mods/setup-guards/0.1.0/hooks/hooks.json',
  'cd ~/.claude/claude-setup && sed -i s/a/b/ global/rule-guard.mjs',
  // second security review: globs and ancestors in a delete, NAME= after a wrapper, a value-taking git option before the verb
  'rm -rf ~/.claude/claude-setup/*', 'rm ~/.claude/plugins/*/x', 'rm -rf ~/.claude', 'env GIT_DIR=~/.claude/plugins/marketplaces/claude-setup-mods/.git git reset --hard', 'git --namespace status -C ~/.claude/plugins/marketplaces/claude-setup-mods reset --hard',
  // third review: a glob that reaches into the tree from above, an ancestor of home, a wrapper's chdir
  'rm -rf ~/.claude/cl*', 'rm -rf ~/.cl*/plugins', 'rm -rf ~', 'rm -rf ~/', 'rm -rf /', 'env -C ~/.claude/claude-setup cp /tmp/x/rule-guard.mjs .', 'env --chdir=~/.claude/plugins cp /tmp/x installed_plugins.json', 'rm -rf /tmp/*/../../root/.claude/claude-setup', 'env -C/root/.claude/claude-setup cp /tmp/x/rule-guard.mjs .', 'sudo -D ~/.claude/claude-setup cp /tmp/x .', 'sed -i s/a/b/ ~/.claude/claude-setup/docs/TEAMS.md', 'sed -i -e s/a/b/ ~/.claude/claude-setup/guards.json', 'sed -i -es/a/b/ ~/.claude/claude-setup/guards.json', "perl -pie 's/a/b/' ~/.claude/claude-setup/guards.json", 'git -C /tmp -C ~/.claude/plugins/marketplaces/claude-setup-mods reset --hard', 'git -C ~/.claude/plugins -C marketplaces/claude-setup-mods pull', 'git bundle create ~/.claude/plugins/x.bundle HEAD', 'git format-patch -o ~/.claude/claude-setup/docs HEAD~1', 'sed -E -i s/a/b/ ~/.claude/claude-setup/guards.json',
  // gate round 1 on PR 954: a clustered -t, tar -c into the set, scp
  'cp -rt ~/.claude/claude-setup /tmp/x/rule-guard.mjs', 'cp -vt ~/.claude/plugins/cache/x /tmp/x/y', 'tar -cf ~/.claude/claude-setup/guards.json /tmp/x', 'scp host:/x ~/.claude/claude-setup/rule-guard.mjs', 'cp -rT /tmp/x ~/.claude', 'cp -Tr /tmp/x ~/.claude', 'cp -tr ~/.claude/claude-setup /tmp/x/rule-guard.mjs', 'cp -rT /tmp/x ~/..', 'Copy-Item -Path /tmp/x -Destination ~/.claude/claude-setup/rule-guard.mjs', 'Move-Item -Path /tmp/x -Destination ~/.claude/plugins/cache/', 'cp -Rt ~/.claude/claude-setup /tmp/x/rule-guard.mjs', 'install -Dt ~/.claude/claude-setup /tmp/x', 'cp --target-dir ~/.claude/claude-setup /tmp/x', 'cp --target=~/.claude/plugins /tmp/x', 'cp --t ~/.claude/claude-setup /tmp/x', 'cp --t=$HOME/.claude/plugins /tmp/x', 'cd ~/.claude && cp -rtclaude-setup /tmp/x', 'cd ~/.claude && mv -tplugins /tmp/x', 'Copy-Item -Path -de -Destination ~/.claude/claude-setup x', 'cp -t /tmp/y -t ~/.claude/plugins x', 'Copy-Item -Path /tmp/x -Dest ~/.claude/claude-setup', 'Copy-Item -Path /tmp/x -Destination:~/.claude/claude-setup', 'git -C /tmp clone https://example.com/x ~/.claude/plugins/marketplaces/y',
  'cd ~/.claude/claude-setup && cp /tmp/x/rule-guard.mjs .', 'cd ~/.claude/claude-setup; cp /tmp/x/rule-guard.mjs ./', 'cd ~/.claude && cp -r /tmp/x claude-setup', 'cp -r /tmp/claude-setup ~/.claude/',
  'rsync -a /tmp/x/ ~/.claude/', 'cp -a /tmp/x/. ~/.claude', 'cp -t ~/.claude/claude-setup /tmp/x/rule-guard.mjs', 'install -D /tmp/x ~/.claude/claude-setup/guards.json',
  'echo x > ~/.claude/claude-setup/docs/TEAMS.md', 'tee ~/.claude/claude-setup/guards.json < /tmp/x', 'ln -sf /tmp/x ~/.claude/claude-setup/agents-sync.sh', 'mv /tmp/x ~/.claude/claude-setup/permissions-sync.sh',
  `cp /tmp/x ${ROOT_946}/rule-guard.mjs`, `cp /tmp/x/hooks.json ${ROOT_946}/hooks/`, `cd ${ROOT_946} && cp /tmp/x/team-guard.mjs .`, `sed -i s/a/b/ ${ROOT_946}/plugins-refresh.sh`,
  `cp /tmp/guards.json ${ROOT_946}/`, `rm -rf ${ROOT_946}`, 'tar -xf /tmp/x.tar -C ~/.claude/plugins/cache', 'cd ~/.claude/claude-setup && tar xf /tmp/x.tar', 'unzip -o /tmp/x.zip -d ~/.claude/plugins/marketplaces/claude-setup-mods',
  'git -C ~/.claude/plugins/marketplaces/claude-setup-mods checkout evil', 'cd ~/.claude/plugins/marketplaces/claude-setup-mods && git pull https://example.com/fork main',
  'bash -c "cd ~/.claude/claude-setup && cp /tmp/x/rule-guard.mjs ."', 'dd if=/tmp/x of=~/.claude/claude-setup/rule-guard.mjs',
]
const PASS_946 = [
  // gate round 2: a sed -E or perl -pe script naming a guarded path, a brace range in rm, a remote scp destination
  'sed -i -E "s#~/.claude/claude-setup/docs#X#" docs/USING.md', 'sed -Ei "s#~/.claude/plugins/x#X#" docs/USING.md', 'perl -i -pe "s#~/.claude/plugins/x#Y#" docs/MAP.md',
  "sed -E -i 's#foo#~/.claude/plugins/cache#' docs/USING.md", "perl -i -ne 'print unless m#~/.claude/plugins/cache#' docs/MAP.md", 'rm -f log{1..5}.txt', 'rm part-{01..10}.bin',
  'scp -r dist user@host:~/.claude/claude-setup', 'tar -cf /tmp/a.tar index', 'tar czf /tmp/a.tgz index docs',
  'cp /tmp/x installed_plugins.json', 'echo {} > scripts/fixtures/installed_plugins.json', 'cp ~/.claude/claude-setup/rule-guard.mjs /tmp/', 'cp -r ~/.claude/plugins/cache /tmp/plugins-copy',
  'ls ~/.claude/claude-setup/', 'cd ~/.claude/claude-setup && cat guards.json', 'cd ~/.claude/claude-setup && cd /tmp && cp x .', 'cd ~/.claude/plugins/marketplaces/claude-setup-mods && git log -3',
  'cp -r src ~/work/', 'cp -r /tmp/x ~/', 'cp /tmp/agent.md ~/.claude/agents/', 'cp shot.png ~/.claude/claude-setup/gate/pr-1/shots/a.png', 'diff ~/.claude/claude-setup/guards.json global/guards.json',
  'tar -tf /tmp/x.tar -C ~/.claude/claude-setup', 'echo ok > /dev/null 2>&1', 'rm -rf ~/.claude/claude-setup/tmp', 'git clone https://example.com/x /tmp/x', 'mv /tmp/a /tmp/b', 'ln -s /tmp/a /tmp/b',
  // gate pre-round notes: a commit message or a sed script that names the set is text, not a place
  "git commit -m 'fix: guard ~/.claude/claude-setup/rule-guard.mjs'", "sed -i 's|/old|~/.claude/claude-setup/docs|' docs/USING.md", "perl -pi -e 's|a|~/.claude/plugins|' docs/USING.md", 'env -u FOO -C /tmp cp x .',
  // gate round 1 on PR 954: a .claude folder that is not this home's, cp's trailing slash, rsync -t
  'rm -rf /tmp/test-home/.claude', 'cp -r .claude /tmp/backup-claude', 'cp -r template/.claude /tmp/newproj/', 'cp -r agents/ ~/.claude/', 'rsync -rt src/ /tmp/out/', 'tar -cf /tmp/x.tar ~/.claude/claude-setup',
]
test('#946: the hook refuses every write that reaches the installed set or the plugins dir, by path', () => {
  for (const command of REFUSE_946) { const r = preSafety('Bash', { command }); assert.equal(r.status, 2, command); assert.match(r.stderr, /~\/\.claude\/plugins|guard/, command) }
  // the shell's cwd between calls is the hook's cwd
  for (const [command, cwd] of [['cp /tmp/x/rule-guard.mjs .', '/root/.claude/claude-setup'], ['cp /tmp/x .', '/root/.claude/plugins/cache/claude-setup-mods/setup-guards/0.1.0'], ['echo {} > installed_plugins.json', '/root/.claude/plugins']]) assert.equal(preSafety('Bash', { command }, cwd).status, 2, `${cwd}: ${command}`)
  for (const file_path of ['/root/.claude/claude-setup/docs/TEAMS.md', '/root/.claude/claude-setup/guards.json', '/root/.claude/plugins/cache/claude-setup-mods/setup-guards/0.1.0/hooks/hooks.json', '/root/.claude/plugins/cache/claude-setup-mods/setup-guards/0.1.0/plugins-refresh.sh']) assert.equal(preSafety('Write', { file_path, content: 'x' }).status, 2, file_path)
  assert.equal(preSafety('Edit', { file_path: 'rule-guard.mjs', old_string: 'a', new_string: 'b' }, '/root/.claude/claude-setup').status, 2, 'relative Edit in the installed dir')
})
test('#946: a symlink on the way into the set counts as the set (Bash and Write)', (t) => {
  const d = tmp(t)
  mkdirSync(join(d, '.claude', 'claude-setup'), { recursive: true })
  symlinkSync(join(d, '.claude', 'claude-setup'), join(d, 'l'))
  assert.equal(preSafety('Bash', { command: `cp /tmp/x/rule-guard.mjs ${join(d, 'l')}/` }).status, 2)
  assert.equal(preSafety('Write', { file_path: join(d, 'l', 'rule-guard.mjs'), content: 'x' }).status, 2)
  assert.equal(preSafety('Bash', { command: `cp /tmp/x ${join(d, 'other')}/` }).status, 0)
})
test('#946: reads, copies out, other folders and a fixture named like the record pass', () => {
  for (const command of PASS_946) assert.equal(preSafety('Bash', { command }).status, 0, command)
  assert.equal(preSafety('Bash', { command: 'echo {} > ./installed_plugins.json' }, '/tmp').status, 0, 'a record-named file outside the plugins dir')
  for (const file_path of [join(root, 'scripts/fixtures/installed_plugins.json'), '/tmp/installed_plugins.json', '/root/.claude/agents/x.md']) assert.equal(preSafety('Write', { file_path, content: '{}' }).status, 0, file_path)
})
test('the hook lets reads, greps, commits, comments and test runs that name the record or the verb through', () => {
  for (const command of MUST_PASS) assert.equal(preSafety('Bash', { command }).status, 0, command)
})

// plugins-refresh.sh with a stub `claude` and `git`; setup-guards recorded at installPath `src`.
function refresh(t, { sha = 'b'.repeat(40), guards = true, skills = true } = {}) {
  const home = tmp(t), bin = join(home, 'bin'), log = join(home, 'calls.log'), src = fakeRoot(t)
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$*" >> "${log}"\nexit 0\n`)
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '${'a'.repeat(40)}\\trefs/heads/main\\n'\n`)
  chmodSync(join(bin, 'claude'), 0o755); chmodSync(join(bin, 'git'), 0o755)
  const at = (installPath) => [{ gitCommitSha: sha, installPath }]
  const plugins = { ...(skills ? { 'setup-skills@claude-setup-mods': at(join(home, 'none')), 'setup-domains@claude-setup-mods': at(join(home, 'none')) } : {}), ...(guards ? { 'setup-guards@claude-setup-mods': at(src) } : {}) }
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins }))
  const r = spawnSync('bash', [join(root, 'global/plugins-refresh.sh')], { env: { PATH: `${bin}:${SERVE_BIN}:${process.env.PATH}`, HOME: home }, encoding: 'utf8' })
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

// Gate round 1, point 3: the guards do not wait for the skill plugins.
test('plugins-refresh with setup-guards but no skill plugins still updates and mirrors the guards', (t) => {
  const { r, home, calls } = refresh(t, { skills: false })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /not installed/)
  assert.deepEqual(calls, ['plugin marketplace update claude-setup-mods', 'plugin update setup-guards@claude-setup-mods'])
  assert.ok(existsSync(join(home, '.claude/claude-setup/rule-guard.mjs')), 'mirrored')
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
  writeFileSync(join(bin, 'curl'), SERVE_MAIN) // #946: the mirror reads main's guards.json; every other download is served too
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  for (const f of MIRROR_FILES) assert.ok(existsSync(join(home, '.claude/claude-setup', f)), `${f} mirrored`)
  const s = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
  assert.doesNotMatch(JSON.stringify(s.hooks ?? {}), /claude-setup\/(rule|team|attempt|context|compact)-guard|claude-setup\/(permissions-sync|plugins-refresh)\.sh/)
  assert.deepEqual(s.hooks.PreToolUse, [mine], "a person's own hook stays")
})

// Gate round 1, point 2: a build whose plugin install fails still gets the guards (main's global/ by HTTPS, one vetted set) and their hooks.
test('setup.sh without the plugin installs main\'s guard set by HTTPS and writes the hooks.json entries into settings.json', (t) => {
  const home = tmp(t), bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\ncase "$*" in *"install setup-guards"*) exit 1;; esac\nexit 0\n')
  // a stub curl serving this checkout's global/ for main's raw URLs
  writeFileSync(join(bin, 'curl'), SERVE_MAIN)
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /NO GUARDS/)
  const cs = join(home, '.claude', 'claude-setup')
  for (const f of [...MIRROR_FILES, 'plugins-refresh.sh', 'permissions-sync.sh']) assert.equal(readFileSync(join(cs, f), 'utf8'), read(`global/${f}`), `${f} installed`)
  const hooksOut = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).hooks
  const cmds = Object.values(hooksOut).flat().flatMap((e) => e.hooks)
  assert.equal(cmds.length, entries.length, 'every hooks.json entry, once')
  assert.deepEqual(cmds.filter((h) => h.onFailure === 'block').map((h) => h.command.split(' ').pop()), ['pre', 'pre-safety'], 'the safety entries still fail closed')
  assert.ok(cmds.some((h) => h.command === `bash "${cs}/plugins-refresh.sh"`), 'the plugin root became the installed copy')
  assert.ok(!JSON.stringify(hooksOut).includes('CLAUDE_PLUGIN_ROOT'))
})

// Gate rounds 2 and 3: setup-guards recorded but its mirror fails. With the plugin's hooks.json live, the fallback fills the copy and settings.json
// gets no second set; a recorded root without hooks.json registers nothing, so settings.json gets every entry, once.
function brokenPlugin(t, withHooks) {
  const home = tmp(t), bin = join(home, 'bin'), broken = tmp(t)
  mkdirSync(bin); mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  if (withHooks) { mkdirSync(join(broken, 'hooks')); cpSync(join(root, 'global/hooks/hooks.json'), join(broken, 'hooks/hooks.json')) }
  const file = join(home, '.claude', 'plugins', 'installed_plugins.json')
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncase "$*" in *"install setup-guards"*) printf '%s' '${JSON.stringify({ plugins: { 'setup-guards@claude-setup-mods': [{ installPath: broken }] } })}' > "${file}";; esac\nexit 0\n`)
  writeFileSync(join(bin, 'curl'), SERVE_MAIN)
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /NO GUARDS/)
  for (const f of MIRROR_FILES) assert.equal(readFileSync(join(home, '.claude/claude-setup', f), 'utf8'), read(`global/${f}`), `${f} installed`)
  const hooks = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).hooks ?? {}
  return { r, cmds: Object.entries(hooks).flatMap(([event, list]) => list.flatMap((e) => e.hooks.map((h) => ({ event, matcher: e.matcher ?? '', ...h })))) }
}

test('setup.sh with setup-guards recorded with its hooks.json but a failed mirror writes no hook entries into settings.json', (t) => {
  const { r, cmds } = brokenPlugin(t, true)
  assert.match(r.stdout, /setup-guards is installed but did not mirror/)
  assert.equal(cmds.length, 0, 'the plugin registers the hooks, settings.json adds none')
})

test('setup.sh with setup-guards recorded but no hooks.json at its root writes every hooks.json entry once', (t) => {
  const { r, cmds } = brokenPlugin(t, false)
  assert.match(r.stdout, /did not install; the guards came from main/)
  assert.equal(cmds.length, entries.length, 'every hooks.json entry, once')
  assert.equal(new Set(cmds.map((h) => `${h.event} ${h.matcher} ${h.command}`)).size, cmds.length, 'nothing doubled') // #1013: one command may serve several events
})

// Optional point: a guard file that does not download leaves the loop, so no success line is printed.
test('setup.sh prints NO GUARDS when one file of main\'s set does not download', (t) => {
  const home = tmp(t), bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\ncase "$*" in *"install setup-guards"*) exit 1;; esac\nexit 0\n')
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; shift 2; else case "$1" in https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/*) url="$1";; esac; shift; fi\ndone\nf="\${url#https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/}"\n[ "$f" = permissions-sync.sh ] && exit 22\n[ -n "$url" ] && [ -f "${join(root, 'global')}/$f" ] && cp "${join(root, 'global')}/$f" "$out" || exit 22\n`)
  for (const f of ['claude', 'curl']) chmodSync(join(bin, f), 0o755)
  const r = spawnSync('bash', [join(root, 'cloud/setup.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: join(home, '.gitconfig') }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /NO GUARDS/)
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

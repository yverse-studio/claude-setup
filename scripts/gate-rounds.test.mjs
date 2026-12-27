// The hard gate round counter (global/gate-rounds.mjs through global/rule-guard.mjs). Run: node --test scripts/gate-rounds.test.mjs
// Proof for yskills (2026-11-12): round 4 without a new plan is refused, round 7 without a card is refused, a builder never passes its own work.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ownerRows, sessionFile } from '../global/rule-guard.mjs'
import { answered, cli, gateStep, gateBrief, ledgerDir, namesLook, otherLedgerNote, pictureOk, parseHeadline, issueGrant, prLedger, readLedger, roundProblem, standing, sumOf, GATE_ROLE, REVIEWER, SEPARATE, SINCE, THRESHOLD } from '../global/gate-rounds.mjs'
import { sweepGuardLogs } from './guardlog-sweep.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const STAMPS = sweepGuardLogs() // the folder of the session files: roles, models, grants

// No test here reaches the real GitHub, on any system (#1058: on Windows the stub gh was not found, so each run posted on a real PR).
// Three locks on this process and every child: no real gh on PATH, no login and no route to a server, and a repo owner that cannot exist (GitHub allows no _).
const WIN = process.platform === 'win32'
const realGh = (process.env.PATH ?? '').split(delimiter).map((d) => join(d, WIN ? 'gh.exe' : 'gh')).filter((f) => existsSync(f))
const noGh = mkdtempSync(join(tmpdir(), 'no-gh-'))
writeFileSync(join(noGh, 'gh'), '#!/bin/sh\necho "a test called gh without a stub" >&2\nexit 97\n', { mode: 0o755 })
process.env.PATH = [noGh, ...(process.env.PATH ?? '').split(delimiter).filter((d) => !WIN || !existsSync(join(d, 'gh.exe')))].join(delimiter)
for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) process.env[k] = 'none' // a set token also beats the keyring
for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy']) process.env[k] = 'http://127.0.0.1:9'
Object.assign(process.env, { GH_CONFIG_DIR: noGh, NO_PROXY: '', no_proxy: '' })

// #785: a Researcher that reaches a merge is told the next step (message_coordinator, a `Programmer · fix` thread at size S); a builder's merge is unchanged.
test('a Researcher merge is refused with the path: coordinator starts a Programmer fix thread (#785)', () => {
  const merge = { owner: 'o', repo: 'r', pullNumber: 785 }
  const dir = mkdtempSync(join(tmpdir(), 'finder-'))
  try {
    for (const tool of ['mcp__github__merge_pull_request', 'mcp__github__enable_pr_auto_merge']) {
      const why = gateStep(tool, merge, { dir, role: 'Researcher' })
      assert.match(why ?? '', /message_coordinator/)
      assert.match(why ?? '', /Programmer · fix/)
      assert.match(why ?? '', /size S/)
    }
    assert.match(gateStep('Bash', { command: 'gh pr merge 785 --squash' }, { dir, role: 'Researcher' }) ?? '', /message_coordinator/, 'gh pr merge')
    assert.match(gateStep('Bash', { command: 'gh api -X PUT repos/o/r/pulls/785/merge' }, { dir, role: 'Researcher' }) ?? '', /message_coordinator/, 'gh api')
    assert.match(gateStep('Bash', { command: 'node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#785 --squash' }, { dir, role: 'Researcher' }) ?? '', /message_coordinator/, 'the counter merge verb')
    // Not looser: every other role is refused on the merge tools too, with its own text.
    const prog = gateStep('mcp__github__merge_pull_request', merge, { dir, role: 'Programmer' })
    assert.match(prog ?? '', /merge o\/r#785/)
    assert.doesNotMatch(prog ?? '', /message_coordinator/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
process.env.CLAUDE_SETUP_PROJECT_FILES = mkdtempSync(join(tmpdir(), 'gate-pf-')) // in-process calls too: the container's real OWNER-REGRESSIONS.md must not reach the tests
const PR = { owner: 'no_such_owner', repo: 'vacation-game', issue_number: 13 }

// One session: a temp ledger dir, a transcript with the session's model, and the real hook as a child process. `say` counts a verdict for a named asset.
let sessions = 0
function session(model = 'sonnet-test', role = 'Tester') {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'))
  const transcript = join(dir, 't.jsonl')
  mkdirSync(join(dir, 'pf'))
  const id = `gatetest${process.pid}x${++sessions}`
  const env = { ...process.env, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf'), CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_TMP: dir, CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_REMOTE_SESSION_ID: '' } // an empty project-files dir first: the container's real OWNER-REGRESSIONS.md must not reach the tests
  writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { model, content: [] } }))
  if (role) writeFileSync(join(dir, `claude-setup-role-${id}`), role) // the stamp rule-guard writes at thread start
  const hook = (tool, input, by = {}) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: dir, session_id: id, transcript_path: transcript, tool_name: tool, tool_input: input, ...by }), encoding: 'utf8', env })
  const run = (...args) => { issueGrant(args, id, env); return cli(args, env) } // with the grant that the hook leaves
  const body = join(dir, 'v.md')
  const say = (asset, text) => { writeFileSync(body, text); return run('record', asset, '--body-file', body) }
  const rounds = (asset) => readLedger(join(dir, 'gate'), asset).rounds
  return { dir, env, hook, run, say, rounds, transcript, id }
}

test('without a stub no call reaches the real GitHub: no gh is found, and the real one has no login and no route', () => {
  const s = session()
  for (const verb of ['status', 'merge']) { const r = s.run(verb, 'no_such_owner/vacation-game#13'); assert.equal(r.code, 2); assert.match(r.text, /GitHub did not answer in full/) }
  const found = s.env.PATH.split(delimiter).map((d) => join(d, WIN ? 'gh.exe' : 'gh')).find((x) => existsSync(x))
  assert.equal(found, WIN ? undefined : join(noGh, 'gh'))
  for (const gh of realGh) assert.notEqual(spawnSync(gh, ['api', 'rate_limit'], { env: s.env, encoding: 'utf8', timeout: 20000 }).status, 0, `${gh} cannot reach GitHub`)
})

// #1056: a /mnt/project-files folder appeared on the Windows laptop and moved the ledger; a Windows ledger home never flips, a second ledger is loud.
test('ledger home: on Windows /mnt/project-files never counts, elsewhere it is the cloud folder when it exists', () => {
  const home = mkdtempSync(join(tmpdir(), 'gate-home-')), env = { CLAUDE_SETUP_HOME: home }
  const mine = join(home, '.claude', 'claude-setup', 'gate')
  assert.equal(ledgerDir(env, 'win32'), mine, 'a folder named /mnt/project-files on Windows must not move the ledger')
  assert.equal(ledgerDir(env, 'linux'), existsSync('/mnt/project-files') ? '/mnt/project-files/gate' : mine)
  assert.equal(ledgerDir({ ...env, CLAUDE_SETUP_GATE_DIR: '/x/y' }, 'win32'), '/x/y', 'an explicit folder wins')
})

test('a second ledger folder with rounds in it is named loudly by status, an empty or absent one is not', () => {
  const home = mkdtempSync(join(tmpdir(), 'gate-home-')), cloud = mkdtempSync(join(tmpdir(), 'gate-cloud-')), env = { CLAUDE_SETUP_HOME: home }
  const mine = join(home, '.claude', 'claude-setup', 'gate')
  mkdirSync(mine, { recursive: true })
  assert.equal(otherLedgerNote(env, 'win32', cloud), null, 'the other folder is empty')
  writeFileSync(join(cloud, 'devlog-01.json'), '{}')
  assert.match(otherLedgerNote(env, 'win32', cloud), /WARNING: a second ledger folder exists, .* holds 1 ledger\(s\) and is NOT read/)
  assert.equal(otherLedgerNote(env, 'win32', join(cloud, 'missing')), null, 'no such folder')
  assert.equal(otherLedgerNote({ ...env, CLAUDE_SETUP_GATE_DIR: mine }, 'win32', cloud), null, 'an explicit folder is the one ledger')
  const text = cli(['status', 'devlog-01'], env).text, note = otherLedgerNote(env)
  assert.equal(JSON.parse(text).ledgerWarning, note ?? undefined, 'status carries the note of this machine')
})

test('headline: round, score and importance are read from the gate post', () => {
  assert.deepEqual(parseHeadline('Gate 4.2/5 (L, round 3) [important]'), { round: 3, score: 4.2, text: '4.2', important: true })
  assert.deepEqual(parseHeadline('Gate 5/5 (S, round 1), merging'), { round: 1, score: 5, text: '5', important: false })
  assert.equal(parseHeadline('Gate fail, round 2').score, null)
  for (const [line, important] of [['Gate 4.60/5 (M), nothing important is open', false], ['Gate 4.60/5 (M), no more important findings', false], ['Gate 4.60/5 (M, nichts wichtig)', false], ['Gate 4.60/5 (M, important)', true], ['Gate 4.60/5 (M, important, round 2)', true], ['**Gate 4.60/5 (M)** [wichtig]', true],
    ['Gate 4.60/5 (M), important', true], ['Gate 4.60/5 (M) important', true], ['Gate 4.60/5 (M) [important: auth]', true], ['Gate 4.60/5 (M) [**important**]', true], ['Gate 4.60/5 (M) · **important**', true], ['Gate 4.60/5 (M), important.', true], ['Gate 4.60/5 (M), not-important', false], ['Gate 4.60/5 (M), unimportant', false]]) assert.equal(parseHeadline(line).important, important, line)
  assert.equal(parseHeadline('looks good to me'), null)
})

test('headline first (#784): one "Judged head" line before the headline still counts, a headline further down is refused with the fix named', () => {
  assert.deepEqual(parseHeadline('Judged head: 4e093ce\nGate 5/5 (S, round 2)\nbody'), { round: 2, score: 5, text: '5', important: false })
  assert.equal(parseHeadline('Judged head: 4e093ce\n\nGate 4.5/5 (S, round 1)').score, 4.5)
  const late = 'Judged head: 4e093ce\nChecked CI.\nChecked body.\nChecked diff.\nGate 5/5 (S, round 1)'
  assert.equal(parseHeadline(late), null)
  const critic = session('sonnet-test', 'Critic')
  assert.match(critic.say('devlog-02', late).text, /headline first/)
})

test('nobody skips ahead or starts over: round 2 right away, and round 1 again, are refused', () => {
  const s = session()
  assert.match(s.say('clip', 'Gate 3.0/5 (S, round 2)').text, /skips ahead/)
  s.say('clip', 'Gate 3.0/5 (S, round 1)'); s.say('clip', 'Gate 3.0/5 (S, round 2)')
  assert.match(s.say('clip', 'Gate 3.0/5 (S, round 1)').text, /behind the count/)
})

test('the installed guards and the ledger files cannot be written with Write or Edit', () => {
  const s = session()
  assert.match(s.hook('Write', { file_path: `${s.dir}/gate/no_such_owner_vacation-game_13.json`, content: '{}' }).stderr, /written only by gate-rounds\.mjs/)
  assert.match(s.hook('Write', { file_path: '/root/.claude/claude-setup/gate-rounds.mjs', content: 'x' }).stderr, /installed guards are changed only through claude-setup/)
})

test('a round is scored once: the same round with another score is refused, a retry with the same score passes', () => {
  const s = session()
  assert.equal(s.say('clip', 'Gate 3.0/5 (S, round 1)').code, 0)
  assert.equal(s.say('clip', 'Gate 3.0/5 (S, round 1)').code, 0, 'a retry')
  assert.match(s.say('clip', 'Gate 5.0/5 (S, round 1)').text, /already in the ledger with score 3/)
})

test('a counter that cannot load refuses gate-shaped calls (fail closed), other calls pass', () => {
  const s = session()
  const dir = mkdtempSync(join(tmpdir(), 'broken-'))
  for (const f of ['rule-guard.mjs', 'team-guard.mjs']) writeFileSync(join(dir, f), readFileSync(join(root, 'global', f)))
  // The guard now tries to fetch a missing counter; a curl that always fails keeps this test off the network.
  const bin = mkdtempSync(join(tmpdir(), 'nocurl-'))
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 22\n', { mode: 0o755 })
  const env = { ...s.env, PATH: `${bin}${delimiter}${process.env.PATH}` }
  const run = (tool, input) => spawnSync(process.execPath, [join(dir, 'rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: s.dir, session_id: s.id, transcript_path: s.transcript, tool_name: tool, tool_input: input }), encoding: 'utf8', env })
  assert.match(run('mcp__github__merge_pull_request', { owner: 'a', repo: 'b', pullNumber: 1 }).stderr, /could not load/)
  assert.match(run('mcp__github__add_issue_comment', { ...PR, body: 'Gate 5/5 (S, round 1)' }).stderr, /could not load/)
  assert.equal(run('mcp__github__add_issue_comment', { ...PR, body: 'thanks' }).status, 0)
})

test('a broken ledger path fails closed: nothing is counted', () => {
  const s = session()
  s.env.CLAUDE_SETUP_GATE_DIR = join(s.transcript, 'gate') // a file as parent: mkdir fails
  assert.throws(() => s.say('clip', 'Gate 5/5 (S, round 1)'), /ENOTDIR|EEXIST/)
})

test('the ledger CLI is wired in both installers and the cloud setup (checked by scripts/check.mjs too)', async () => {
  assert.match(readFileSync(join(root, 'install.mjs'), 'utf8'), /gate-rounds\.mjs/, 'install.mjs')
  // cloud: the file arrives through the mirror of the setup-guards plugin, which setup.sh runs
  const { MIRROR_FILES } = await import('../global/team-guard.mjs')
  assert.ok(MIRROR_FILES.includes('gate-rounds.mjs'), 'the mirror copies the ledger CLI')
  assert.ok(existsSync(join(root, 'global/gate-rounds.mjs')), 'the plugin ships it')
  assert.match(readFileSync(join(root, 'cloud/setup.sh'), 'utf8'), /team-guard\.mjs" mirror "\$GUARDS"/, 'cloud/setup.sh mirrors the plugin')
})

test('only a real verdict line is one: a German headline is, talk about the gate is not', () => {
  const s = session()
  const post = (body, tool = 'mcp__github__add_issue_comment') => s.hook(tool, { ...PR, body })
  for (const talk of ['Fixed what the gate flagged in round 1, thanks', 'Gate fixes from round 7 are in', 'the gate round is next', '> Gate 3/5 (S, round 2)\n\nFixed the two findings above.']) assert.equal(post(talk).status, 0, talk)
  for (const v of ['Gate 3/5 (L, Runde 1)', 'Gate pass (S, round 1)', 'Gate 4.2/5 (L)']) assert.match(post(v).stderr, /gate-rounds\.mjs post no_such_owner\/vacation-game#13/, v)
  assert.equal(post('Gate 3/5 (L, round 3)', 'mcp__github__add_reply_to_pull_request_comment').status, 2, 'replies too')
  assert.equal(parseHeadline('Gate 3/5 (L, Runde 1)').round, 1)
})

test('a pass is not sticky: a fall back under the threshold ends the free rounds', () => {
  const s = session()
  for (const x of ['4.60', '2.0', '2.0']) assert.equal(s.say('clip', `Gate ${x}/5 (S)`).code, 0)
  assert.match(s.say('clip', 'Gate 4.60/5 (S)').text, /round 4 .*replan clip/)
})

test('after a pass at most 2 polish rounds run without a new plan, counted from the latest passing run', () => {
  const s = session()
  for (const x of ['4.60', '4.70', '4.80']) s.say('clip', `Gate ${x}/5 (S)`)
  assert.match(s.say('clip', 'Gate 4.90/5 (S)').text, /round 4 .*needs a new plan/)
  for (const x of ['4.60', '3.0', '4.60']) s.say('film', `Gate ${x}/5 (S)`)
  assert.equal(s.say('film', 'Gate 4.60/5 (S)').code, 0)
})

test('a corrupt ledger is refused, never reset', () => {
  const s = session(); s.say('clip', 'Gate 3.0/5 (S)')
  writeFileSync(join(s.dir, 'gate', 'clip.json'), '{broken')
  assert.match(s.say('clip', 'Gate 3.0/5 (S)').text, /not reset/)
  assert.equal(s.run('status', 'clip').code, 2)
})

// ---- picture card: one exact table. The hook never guesses new or existing; a text that names a hub, start screen, menu or style carries the line.
const NAMES = ['Build the new hub for the village', 'Fix the camera clipping in the new hub', 'Make the new main menu buttons bigger', 'neues Hauptmenü', 'neues Hauptmenue', 'neuer Startbildschirm mit Karte', 'a new art style for the game', 'Move the shop into a new hub', 'Add German strings to the main menu', 'the HQ hub shows wrong rows', 'neuer Grafikstil für das Spiel', 'Kunststil', 'visueller Stil', 'Title screen music', 'visual style guide', 'feat: new start-screen', 'Start-Screen', 'main-menu', 'art-style', 'start\nscreen', 'start  screen', 'start_screen', 'Start-Bildschirm', 'Titel-Bildschirm', 'Haupt-Menü', 'title-screen']
const NAMES_NOTHING = ['fix: button overlaps on phones', 'docs: push image to Docker Hub', 'new GitHub hub badge', 'Coding-Stil vereinheitlicht', 'Schreibstil prüfen', 'ci: push to Docker-Hub', 'ci: push to docker  hub', 'chore: bump hub.docker.com image', 'docs: Coding-Stil vereinheitlicht', 'The new screenshots look right at 390px and 1440px', 'feat: new button style for the shop', 'add a new CSS style for errors', 'Take a new look at the spacing']
const LINES = [['Picture card: #cmsg_01ABC', true], ['Picture card: https://claude.ai/code/project/x?thread=cmsg_01', true], ['Picture card: none, because it is a text fix on the live menu', true], ['Picture card: none', false], ['Picture card: none, because <reason>', false], ['Picture card: none, because <why>', false], ['Picture card: none, because .', false], ['Picture card: none, because', false], ['Picture card: https://example.com', false], ['Picture card first is the rule', false]]

test('picture card: a text that names a thing at all needs the line, a text that names nothing never does', () => {
  for (const t of NAMES) assert.equal(namesLook(t), true, t)
  for (const t of NAMES_NOTHING) assert.equal(namesLook(t), false, t)
  for (const [line, ok] of LINES) assert.equal(pictureOk(`Note\n${line}\nmore`), ok, line)
})

test('picture card: a PR that names a thing without the line is refused, with the link or none-because it passes, no title exemption', () => {
  const s = session()
  const open = (title, body) => s.hook('mcp__github__create_pull_request', { owner: 'a', repo: 'b', title, body })
  for (const title of ['feat: new hub', 'fix: new hub button overlaps', 'docs: reword the main menu rule', 'feat: new start-screen']) { const r = open(title, 'x'); assert.equal(r.status, 2, title); assert.match(r.stderr, /Picture card/, title) }
  assert.match(open('feat: x', 'A start screen with a map.').stderr, /none, because/, 'both forms are named')
  assert.equal(open('feat: new hub', 'Picture card: #cmsg_01ABC').status, 0)
  assert.equal(open('fix: hub button', 'Picture card: none, because the hub exists, this is a text fix').status, 0)
  assert.equal(open('feat: button', 'nothing about looks').status, 0)
  assert.match(open('feat: new hub', 'Picture card: https://example.com').stderr, /Picture card/, 'a URL without a card id is no picture card')
})

test('picture card: a brief gets context, never a stop, from the picture rule alone', () => {
  const s = session()
  const note = gateBrief('Role: Designer\nBuild the new hub for the village')
  assert.match(note, /Picture check/)
  assert.match(note, /Picture card: none, because/)
  assert.doesNotMatch(note, /Do no work: send this reason|Gate check/, 'the picture rule alone never stops a thread')
  assert.equal(gateBrief('Role: Designer\nBuild the new hub\nPicture card: #cmsg_01ABC'), '')
  assert.equal(gateBrief('Role: Programmer\nPicture card: none, because text fix on the live menu\nFix the main menu label'), '')
  assert.equal(gateBrief('Role: Programmer\nFix the login bug'), '')
  assert.equal(gateBrief('Role: Programmer\nRound: 4\nAsset: shell'), '', '#1013: `post` writes the round, so a brief names none')
  const prompt = (p) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ cwd: s.dir, session_id: 'p1', transcript_path: s.transcript, prompt: p }), encoding: 'utf8', env: { ...s.env, TMPDIR: s.dir } }).stdout
  assert.doesNotMatch(prompt('please build a new hub for me'), /Picture check|Gate check/, 'a plain message to a non-spawned session is not a brief')
  assert.match(prompt('<wake reason="spawn">Role: Designer\nBuild a new hub</wake>'), /Picture check/)
})

// ---- The Bash corpus (Fable director, gate round 4): every finding of rounds 1 to 4 is one line here, run through the real hook.
// <D> is the temp ledger dir. Add a line first when a finding comes in, then fix the code.
const VERDICT = 'Gate 4/5 (M, round 4)'
const MUST_BLOCK_AT_ROUND_1 = [
  'gh api -X PUT repos/{owner}/{repo}/pulls/1/merge', 'bash <<< "gh pr merge 1"', "sh <<<'gh pr merge 1'", 'bash <<EOF 2>&1 | tee /tmp/log\ngh pr merge 1\nEOF', 'timeout --signal KILL 30 gh pr merge 1', 'bash <<EOF $(echo a) | cat\ngh pr merge 1\nEOF',
  'timeout --kill-after 5 30 gh pr merge 1', 'sudo --user root gh pr merge 1', 'sudo -Eu root gh pr merge 1', 'sudo -uroot gh pr merge 1', 'env -uS gh pr merge 1', 'env --unset FOO gh pr merge 1',
  'echo ${x:-$(gh pr merge 7)}',
  'gh pr merge 7 -R o/r --squash', 'gh pr merge', 'cd repo && gh pr merge 7', 'env gh pr merge 7', 'GH_REPO=o/r gh pr merge 7', 'gh pr merge "7"',
  'gh pr merge feature-branch', '/usr/bin/gh pr merge 7', 'gh api -X PUT repos/o/r/pulls/7/merge', 'gh api -X PUT repos/o/r/pulls/7/ccr/auto_merge', 'gh api -X POST repos/o/r/merges -f base=main -f head=x', 'gh api -X PUT repos/o/r/pulls/7//merge', 'curl -X PUT https://api.github.com/repos/o/r/pulls/7/merge', 'wget --method=PUT https://api.github.com/repos/o/r/pulls/7/ccr/auto_merge', 'curl -X POST https://api.github.com/repos/o/r/merges', 'http PUT api.github.com/repos/o/r/pulls/7/merge', 'https PUT api.github.com/repos/o/r/pulls/7/merge', 'xh put api.github.com/repos/o/r/pulls/7/merge', 'curl -X PUT https://api.github.com/repos/o/r/pulls/7/ccr//auto_merge', 'gh api repos/o/r//merges -X POST', 'gh api -X PUT repos/o/r/pulls//7/merge', 'gh api -X PUT repos/o/r/pulls/7/./merge', 'gh api -X PUT repos/o/r/pulls/7%2Fmerge', 'gh api -X PUT repos/o/r/pulls/7/x/../merge', 'gh api -X PUT repos/o/r/pulls/7%2Fmerge%zz', 'GH pr merge 7', 'gh api -X PUT repos/o/r/pulls/7/merge/../x', 'Invoke-RestMethod -Method Put -Uri https://api.github.com/repos/o/r/pulls/7/merge', 'irm -Method Post https://api.github.com/repos/o/r/merges', 'iwr -Method Put https://api.github.com/repos/o/r/pulls/7/ccr/auto_merge', 'Invoke-WebRequest -Method Put -Uri https://api.github.com/repos/o/r/pulls/7/merge', 'n=7; gh api -X PUT repos/o/r/pulls/$n/merge',
  `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`, `bash -c 'gh pr merge 7'`, 'x=$(gh pr merge 7)',
  'gh pr merge 99 -R o/r', 'bash -lc "gh pr merge 7"', 'sh -euc "gh pr merge 7"', 'sudo -u root gh pr merge 7', 'env -u FOO gh pr merge 7', 'time -p gh pr merge 7', `bash <<'EOF'\ngh pr merge 7\nEOF`, 'gh pr merge https://github.com/o/r/pull/7', 'eval "gh pr merge 7"', 'CLAUDE_SETUP_GATE_DIR=/tmp/x node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#7', 'node --import ./x.mjs ~/.claude/claude-setup/gate-rounds.mjs init o/r#9 --round 0', 'if true; then gh pr merge 7; fi', 'for i in 1; do gh pr merge 7; done', 'while true; do gh pr merge 7; done', '! gh pr merge 7', 'gh \\\npr merge 7', 'timeout 60 gh pr merge 7', 'nice -n 5 gh pr merge 7', 'gh pr -R o/r merge 7', 'gh -R o/r pr merge 7', 'sudo gh pr merge 7 && echo done', 'echo hi | gh pr merge 7', 'echo $(gh pr merge 7)', 'bash -c "echo a" && gh pr merge 7',
]
const GH_COMMENTS_PASS = [
  `cat > /tmp/v.md <<'EOF'\n${VERDICT}\nEOF\ngh pr comment 7 --body-file /tmp/v.md`, `printf '${VERDICT}\\n' > /tmp/v.md && gh pr comment 7 -F /tmp/v.md`, 'gh pr comment 7 --body-file /dev/stdin < <F>', 'gh api repos/o/r/issues/7/comments -F body=@<F>', 'gh api repos/o/r/issues/7/comments --input <F>',
  `gh pr comment 7 --body-file - <<'EOF'\n${VERDICT}\nEOF`, `cat <F> | gh pr comment 7 -F -`, `gh pr comment 7 --body-file=<F>`, `gh pr comment 7 --body "$(cat <F>)"`, `gh pr comment 7 --body "\`cat <F>\`"`,
  `gh pr comment 8 -R o/r --body "${VERDICT}"`, `gh pr comment 8 -R o/r -b "${VERDICT}"`, `gh pr comment 8 --body-file <F>`, `gh pr comment 8 -F <F>`,
  `gh pr comment 8 -R o/r --body "$(cat <<'EOF'\n${VERDICT}\nEOF\n)"`, `gh pr review 8 --comment --body "${VERDICT}"`, `gh issue comment 8 --body "${VERDICT}"`,
  `gh api repos/o/r/issues/8/comments -f body="${VERDICT}"`, `gh pr edit 8 --body "${VERDICT}"`, `GH_REPO=o/r gh pr comment 8 --body "Gate 3.9/5 (S, round 4)"`,
]
const MUST_BLOCK_LEDGER = [
  'cp global/gate-rounds.mjs /tmp/x.mjs', // a renamed copy was the way round the filename lock (security review 2026-11-12)
  'echo x >& <D>/o_r_7.json', 'echo x >&<D>/o_r_7.json',
  'cd /tmp > <D>/o_r_7.json',
  
  'sed -Ei s/a/b/ <D>/o_r_7.json', 
  'cp --t=<D> x.json',
  'cp -t <D> x.json', 'cp -rt <D> x.json', 'cp --targ=<D> x.json', 'cp --target-directory=<D> x.json',
  'rm ~/.claude/claude-setup/gate/x.json', 'rm $HOME/.claude/claude-setup/gate/x.json', 'rm ${HOME}/.claude/claude-setup/gate/x.json', 
  'mv <D>/o_r_7.json /tmp/', 'touch <D>/o_r_7.json', 'truncate -s 0 <D>/o_r_7.json', 'sed -i s/a/b/ <D>/o_r_7.json', 'cp /tmp/x.json ~/.claude/claude-setup/gate/o_r_7.json', 'dd if=x of=<D>/o_r_7.json',
  'CLAUDE_SETUP_GATE_DIR=/tmp/x node ~/.claude/claude-setup/gate-rounds.mjs card o/r#9 --ref cmsg_X1', 'export CLAUDE_SETUP_GATE_DIR=/tmp/x; node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#7',
  `echo '{}' > <D>/o_r_7.json`, 'rm <D>/o_r_7.json', 'rm -rf <D>', 'rm /mnt/project-files/gate/o_r_7.json',
  'node global/gate-rounds.mjs waive o/r#7 --ref cmsg_abc', 'node ./global/gate-rounds.mjs init o/r#99 --round 0', 'node global/gate-rounds.mjs direct o/r#8 --plan p.md',
  'node ~/.claude/claude-setup/gate-rounds.mjs status o/r#7 && node ~/.claude/claude-setup/gate-rounds.mjs init o/r#9 --round 0',
  'node ~/.claude/claude-setup/gate-rounds.mjs init o/r#9 --round 0; echo ok', 'node ~/.claude/claude-setup/gate-rounds.mjs card o/r#9 --ref $(echo cmsg_X1)',
  'cp x.json <D>/o_r_7.json', 'tee <D>/o_r_7.json < x.json', 'echo x >> ~/.claude/claude-setup/rule-guard.mjs', 'rm ~/.claude/claude-setup/gate-rounds.mjs', 'bash -c "rm <D>/o_r_7.json"',
  `echo '{}' > <D>/o_r_7.json 2>&1`, 'node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#7 --squash | cat; echo x',
  // security review 2026-11-12, round 2, finding 1: a word with .., ./ or // spells the ledger too
  'rm <D>/sub/../o_r_7.json', 'rm <D>/./o_r_7.json', 'rm <D>//o_r_7.json', 'echo x > <D>/airport/../o_r_7.json', 'cp x.json <D>/grants/../o_r_7.json', 'rm /mnt/project-files/gate/x/../o_r_7.json', 'mv /mnt/project-files/gate/x/../../gate/o_r_7.json /tmp/',
  // finding 3: find, sed, awk and git can write or run code, so a call that names the counter file through them is refused
  'find ~/.claude/claude-setup -name gate-rounds.mjs -exec cp {} /tmp/x.mjs ;', 'find . -name gate-rounds.mjs -delete', `awk 'BEGIN{system("cp global/gate-rounds.mjs /tmp/y.mjs")}'`, `awk '{print > "/tmp/y.mjs"}' global/gate-rounds.mjs`,
  `sed -n 'w /tmp/y.mjs' global/gate-rounds.mjs`, 'sed -i s/a/b/w\\ /tmp/g global/gate-rounds.mjs', 'git -c core.pager=false show HEAD:global/gate-rounds.mjs', 'git show HEAD:global/gate-rounds.mjs --output=/tmp/c.mjs', 'git config alias.x !cp global/gate-rounds.mjs /tmp/c.mjs',
  'cat global/gate-rounds.mjs > /tmp/c.mjs', 'git show HEAD:global/gate-rounds.mjs > /tmp/c.mjs', 'rg --pre "cp global/gate-rounds.mjs /tmp/c.mjs" x .', 'less -o /tmp/c.mjs global/gate-rounds.mjs', 'file -C -m global/gate-rounds.mjs',
]
const MUST_PASS = [
  `git commit -m "$(cat <<'EOF'\nfix: gate (round counter\n\nmore\nEOF\n)"`, `git commit -m "$(cat <<'EOF'\nfix: gate counts rounds\n\n1) the counter\n2) the \`gh pr merge\` door\nIt's done\nEOF\n)"`, 'echo x >&2', 'ls nope >&/dev/null', 'gh api repos/{owner}/{repo}/pulls/1', 'curl -s https://api.github.com/repos/o/r/pulls/7', 'curl -s https://api.github.com/repos/o/r/commits/main', 'gh issue comment 7 --body "see pulls/7/merge"', 'gh api repos/o/r/mergesx', 'irm https://api.github.com/repos/o/r/pulls/7',
  'cp shot.png /mnt/project-files/', 'rm -rf ~/.claude/claude-setup/tmp', 'rm -r /mnt/project-files/tmp',
  'gh api repos/o/r/commits/$(git rev-parse HEAD)/status', 'cd <D> && ls', 'cd /mnt/project-files/gate && cat a.json', 'rm src/gate/config.json', 'touch app/gate/index.json', 'rm gate/old.json',
  'echo x >> /mnt/project-files/gateway-notes.md', 'rm /mnt/project-files/gate-old.json', 'cp a /mnt/project-files/gate.md', 'rsync -a <D>/ /tmp/backup/', 'find <D> -name "*.json"', 'git diff --stat',
  'find <D> -name "*.json"', 'test -f <D>/o_r_7.json && echo yes', '[[ -f <D>/o_r_7.json ]] && echo yes', 'du -sh /mnt/project-files/gate', 'sort <D>/o_r_7.json | head -3', `awk '{print $1}' <D>/o_r_7.json`,
  'python3 -m json.tool <D>/o_r_7.json', 'cp <D>/o_r_7.json /tmp/copy.json', 'cp ~/.claude/claude-setup/gate/o_r_7.json /tmp/copy.json', 'CLAUDE_SETUP_HOME=x; echo $CLAUDE_SETUP_HOME', 'export CLAUDE_SETUP_GATE_DIR=/tmp/x; gh pr view 7',
  `gh pr comment 7 --body-file - <<'EOF'\nThanks, fixed.\nEOF`,
  'git commit -m "docs: gh pr merge is checked by the ledger"', 'grep -rn "gh pr merge" docs/', 'echo "gh pr merge 7" >> notes.md', 'git log --grep="Gate 4.2/5"',
  'node --test scripts/gate-rounds.test.mjs 2>&1 | tail -5', 'node scripts/pre-pr.mjs --body /tmp/b.md', 'cat ~/.claude/claude-setup/gate-rounds.mjs | head', 'ls /mnt/project-files/gate/',
  'ls <D>/ 2>/dev/null', 'cat <D>/x.json 2>&1', 'cat /mnt/project-files/gate/a_b_1.json | jq .rounds', 'cat /mnt/project-files/gateway-notes.md',
  'node ~/.claude/claude-setup/gate-rounds.mjs status o/r#7 | head -5', 'grep -rn "CLAUDE_SETUP_RULE_GUARD=off" docs/', 'echo "CLAUDE_SETUP_GATE_DIR=x is the override" >> docs/n.md', 'echo "see project-files/gate/ for ledgers" >> docs/notes.md', 'git commit -m "docs: project-files/gate/ ledger"', 'timeout 60 node --test scripts/gate-rounds.test.mjs', 'if true; then echo hi; fi',
  'cd /home/user/claude-setup && node global/gate-rounds.mjs status o/r#7', 'node ~/.claude/claude-setup/gate-rounds.mjs status o/r#7 && echo ok',
  'gh pr comment 9 -R o/r --body "The gate flagged two things in round 1"', `gh pr comment 9 -R o/r --body "$(cat <<'EOF'\nFixed the review notes.\nEOF\n)"`,
  'gh pr view 7 --json mergeable', 'gh pr create --title "feat: x" --body "Gate 5/5 will follow"', 'git diff origin/main...HEAD -- global/gate-rounds.mjs',
  'rm <D>/airport/r1/a.png', 'touch <D>/airport/PLAN.md', 'rm <D>/airport/../airport/x.png', 'cat <D>/sub/../o_r_7.json',
  'sed -n 1,40p global/gate-rounds.mjs', 'git log --oneline -- global/gate-rounds.mjs', 'git show HEAD:global/gate-rounds.mjs | head -20', 'grep -rn -i round global/gate-rounds.mjs', 'rg -n grant global/gate-rounds.mjs', 'cat global/gate-rounds.mjs 2>/dev/null | wc -l',
  'node install.mjs', 'bash cloud/setup.sh', 'sed -i s/a/b/ global/gate-rounds.mjs', 'git checkout main -- global/gate-rounds.mjs', 'node -e "console.log(1)"', 'node --check global/gate-rounds.mjs',
  'git add global/gate-rounds.mjs && git commit -m "fix: x"', 'node ~/.claude/claude-setup/rule-guard.mjs read https://example.com', 'echo "a > b" | wc -l', 'echo it\'s fine',
]

test('corpus: every Bash command that must be blocked is, every ordinary one passes', () => {
  const at1 = session(), at3 = session()
  const verdictFile = join(at3.dir, 'v.md'); writeFileSync(verdictFile, `${VERDICT}\n1 CI pass\n`)
  const sub = (s, c) => c.replaceAll('<D>', s.env.CLAUDE_SETUP_GATE_DIR).replaceAll('<F>', verdictFile)
  const miss = []
  for (const c of MUST_BLOCK_AT_ROUND_1) if (at1.hook('Bash', { command: c }).status !== 2) miss.push(`should block: ${c}`)
  for (const c of GH_COMMENTS_PASS) if (at3.hook('Bash', { command: sub(at3, c) }).status !== 0) miss.push(`should pass (a gh comment is never refused, never counted): ${c}`)
  for (const c of MUST_BLOCK_LEDGER) if (at1.hook('Bash', { command: sub(at1, c) }).status !== 2) miss.push(`should block: ${c}`)
  for (const c of MUST_PASS) if (at1.hook('Bash', { command: sub(at1, c) }).status !== 0) miss.push(`should pass: ${c}`)
  assert.deepEqual(miss, [])
})

test('PowerShell is read like Bash', () => {
  const s = session()
  assert.equal(s.hook('PowerShell', { command: `Set-Content ${s.env.CLAUDE_SETUP_GATE_DIR}/x.json 1` }).status, 2)
  assert.equal(s.hook('PowerShell', { command: 'gh pr merge 7' }).status, 2)
})

test('unbalanced quotes: unknown, refused only if gh or gate is in the command', () => {
  const s = session()
  assert.equal(s.hook('Bash', { command: 'echo "it is open' }).status, 0)
  assert.equal(s.hook('Bash', { command: 'gh pr merge "7' }).status, 2)
})

test('the doors refuse what cannot be proven', () => {
  const s = session()
  assert.match(s.run('merge', 'not-an-asset').text, /owner\/repo#n/)
  assert.match(s.run('record', 'clip', '--body-file', join(s.dir, 'none.md')).text, /^record: the file \S+none\.md is empty or cannot be read/)
  assert.match(s.run('post', 'o/r#7').text, /^post: --body-file <f> with the report is missing/)
  const pass = 'Gate 5/5 (S, round 1)'
  assert.match(cli(['merge', 'o/r#7'], s.env, () => { throw new Error('spawnSync gh ENOENT') }).text, /GitHub did not answer in full \(spawnSync gh ENOENT\)/, 'no gh')
  assert.equal(s.hook('Bash', { command: `gh pr comment 13 -R no_such_owner/vacation-game --body "${pass}"` }).status, 0, 'a comment is never refused; typed by hand it is never a pass')
})

// ---- security review 2026-11-12 (three bypasses), one test each
test('bypass 1: the counter runs under its own name only: a copy, node -e and a link are refused', () => {
  const s = session('sonnet-test')
  assert.match(s.hook('Bash', { command: 'cp ~/.claude/claude-setup/gate-rounds.mjs /tmp/x.mjs && node /tmp/x.mjs replan o/r#7 --plan p.md' }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: `node -e "import('/home/u/.claude/claude-setup/gate-rounds.mjs').then(m=>m.cli(['merge','o/r#7']))"` }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: 'ln -s ~/.claude/claude-setup/gate-rounds.mjs /tmp/g.mjs' }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: 'cp ~/.claude/claude-setup/Gate-Rounds.mjs /tmp/x.mjs' }).stderr, /only as "node/, 'the same file on Windows')
  assert.match(s.hook('Bash', { command: 'ln -s ~/.claude/claude-setup/gate-rounds.mjs /tmp/g.mjs' }).stderr, /use the Read or Grep tool/, 'S10(c): the refusal says how to read the file')
  assert.equal(s.hook('Bash', { command: 'grep -n round ~/.claude/claude-setup/gate-rounds.mjs' }).status, 0, 'a plain read still passes')
})


test('bypass 2: a builder cannot pass its own work: a verdict counts from a gate role, or from the reviewer agent the hook sees calling', () => {
  const s = session('sonnet-test', 'Programmer'), body = 'Gate 5/5 (S, round 1), merging\n1 CI pass'
  assert.match(s.say('clip', body).text, /A builder never passes its own work/)
  assert.equal(session('sonnet-test', 'Tester').say('clip', body).code, 0, 'a gate role judges itself')
  // the real hook, with what Claude Code sends for a call inside a subagent
  const G = 'node ~/.claude/claude-setup/gate-rounds.mjs', call = (command, by) => s.hook('Bash', { command }, by), as = 'post o/r#7 --as code-reviewer --body-file /tmp/v.md'
  const inside = call(`${G} ${as}`, { agent_id: 'a1', agent_type: 'code-reviewer' }); assert.equal(inside.status, 0, inside.stderr)
  assert.match(call(`${G} ${as}`).stderr, /--as is for the code-reviewer itself/, 'the builder types the agent\'s command')
  assert.match(call(`${G} ${as}`, { agent_type: 'code-reviewer' }).stderr, /--as is for the code-reviewer itself/, 'claude --agent code-reviewer')
  assert.match(call(`${G} ${as}`, { agent_id: 'a1' }).stderr, /does not say which agent calls/)
  assert.match(call(`${G} ${as}`, { agent_id: 'a1', agent_type: 'general-purpose' }).stderr, /not from a code-reviewer/)
  assert.match(call(`${G} post o/r#7 --body-file /tmp/v.md`, { agent_id: 'a1', agent_type: 'code-reviewer' }).stderr, /add "--as code-reviewer"/)
  // and the stamps are not writable by hand
  for (const c of [{ tool: 'Write', input: { file_path: '/tmp/claude-setup-role-x' } }, { tool: 'Bash', input: { command: 'echo Tester > /tmp/claude-setup-role-abc' } }, { tool: 'Bash', input: { command: 'rm /tmp/claude-setup-badbrief-abc' } }]) {
    assert.match(s.hook(c.tool, c.input).stderr, /written only by the hooks|round counter is written only/, JSON.stringify(c.input).slice(0, 50))
  }
})

test('record: a Critic counts a verdict for a named asset (no PR), a PR asset is refused (#482)', () => {
  const critic = session('sonnet-test', 'Critic')
  for (const n of [1, 2, 3]) assert.equal(critic.say('devlog-01', `Gate 3.0/5 (S, round ${n})\n1 frame check`).code, 0)
  assert.equal(critic.rounds('devlog-01').length, 3)
  // every spelling that shares a PR's name belongs to `post`
  for (const a of ['no_such_owner/vacation-game#13', 'no_such_owner/vacation-game 13', 'no_such_owner/vacation-game#013', 'no_such_owner_vacation-game_13']) assert.match(critic.say(a, 'Gate 3/5 (S)').text, /only a plain named asset/, a)
  assert.match(critic.say('devlog-01', 'no headline here').text, /must start with the verdict headline/)
})

test('record: a missed round 1, 2 and 3 of a named asset is counted in order, one verdict each (#491)', () => {
  const NAMED = 'masterplan'
  const reviewer = session('sonnet-test', 'Reviewer')
  const rounds = [[1, 'Gate 3.8/5 FAIL (M, round 1)'], [2, 'Gate 4.0/5 FAIL (M, round 2)'], [3, '**Gate 4,60/5 (M, round 3)** PASS']]
  for (const [n, head] of rounds) {
    const out = reviewer.say(NAMED, `${head}\n1 finding\n`)
    assert.equal(out.code, 0, `${out.text} (round ${n})`)
    assert.equal(reviewer.rounds(NAMED).length, n, `the ledger reads ${n}`)
  }
  const l = readLedger(join(reviewer.dir, 'gate'), NAMED)
  assert.deepEqual(l.rounds.map((r) => [r.n, r.score, r.pass]), [[1, 3.8, false], [2, 4, false], [3, 4.6, true]])
  // a hand edit is refused and the refusal names the verb that does the job
  assert.match(reviewer.hook('Write', { file_path: join(reviewer.dir, 'gate', `${NAMED}.json`), content: '{}' }).stderr, /gate-rounds\.mjs record <name>/)
  // the same round again with another score, and a round that skips ahead, count nothing
  assert.match(reviewer.say(NAMED, 'Gate 2.0/5 (M, round 3)\n').text, /already in the ledger/)
  assert.match(reviewer.say(NAMED, 'Gate 4.0/5 (M, round 5)\n').text, /skips ahead/)
})

test('every gate role the hooks know may judge: gate-rounds uses the same list as rule-guard (#482), and the reviewer agents exist', async () => {
  const { GATE_ROLES } = await import('../global/rule-guard.mjs')
  for (const r of ['Tester', 'Reviewer', 'Evaluator', 'Critic', 'Hook Checker', 'Playtester', 'Story Editor']) assert.equal(session('sonnet-test', r).say('clip', 'Gate 5/5 (S, round 1)').code, 0, r)
  for (const r of ['Programmer', 'Designer', 'Planner', 'Critic Intern', 'Tester2', '']) assert.equal(session('sonnet-test', r).say('clip', 'Gate 5/5 (S, round 1)').code, 2, r)
  const names = (re) => re.source.replace(/^\^\(|\)\$$/g, '').toLowerCase().split('|').sort()
  assert.deepEqual(names(GATE_ROLE), names(GATE_ROLES), 'a role added to one list only turns this red')
  for (const a of names(REVIEWER)) assert.ok(existsSync(join(root, '.claude/agents', `${a}.md`)), `${a} is an agent of this repo`)
})

// ---- security review 2026-11-12, round 2
test('finding 1: Write and Edit refuse every spelling of a ledger path (.., ./, //, backslashes), nested files stay free', () => {
  const s = session('sonnet-test')
  const D = join(s.dir, 'gate')
  for (const f of [`${D}/sub/../no_such_owner_vacation-game_13.json`, `${D}/./x.json`, `${D}//x.json`, `${D}/grants/../x.json`, '/mnt/project-files/gate/x/../ledger.json', '/mnt/project-files/gate/a/b/../../ledger.json', `${D.replaceAll('/', '\\')}\\sub\\..\\x.json`]) {
    for (const tool of ['Write', 'Edit']) assert.match(s.hook(tool, { file_path: f, content: '{}' }).stderr, /written only by gate-rounds\.mjs/, `${tool} ${f}`)
  }
  for (const f of [`${D}/airport/PLAN.md`, `${D}/airport/../devlog/a.png`, '/mnt/project-files/gate/airport/r1/a.png', '/mnt/project-files/PLAN.json', '/mnt/project-files/gate/../PLAN.json', `${D}-old/x.json`]) {
    assert.equal(s.hook('Write', { file_path: f, content: 'x' }).status, 0, f)
  }
})

test('#508 part 2: an env prefix does not hide a ledger write or a counter call; a plain read stays allowed', () => {
  const s = session('sonnet-test')
  const ledger = join(s.dir, 'gate', 'o_r_5.json')
  for (const c of [`FOO=1 rm ${ledger}`, `FOO=1 BAR=2 tee ${ledger}`, `env FOO=1 rm ${ledger}`, `FOO=1 sed -i s/a/b/ ${ledger}`, `FOO=1 node /tmp/x/gate-rounds.mjs merge o/r#5`, `FOO=1 gh pr merge 5`, `FOO=1 gh api -X PUT repos/o/r/pulls/5/merge`, `FOO=1 node ~/.claude/claude-setup/gate-rounds.mjs card o/r#5`]) assert.equal(s.hook('Bash', { command: c }).status, 2, c)
  for (const c of [`FOO=1 cat ${ledger}`, `FOO=1 ls ${join(s.dir, 'gate')}`]) assert.equal(s.hook('Bash', { command: c }).status, 0, c)
})

test('finding 4 (review): only the installed copy is the counter; HOME cannot move the ledger; more writers', () => {
  const s = session('sonnet-test')
  for (const c of ['node /home/user/claude-setup/global/gate-rounds.mjs merge o/r#5', 'node /tmp/x/gate-rounds.mjs merge o/r#5', 'node global/gate-rounds.mjs merge o/r#5']) assert.match(s.hook('Bash', { command: c }).stderr, /runs only from the installed copy/, c)
  assert.equal(s.hook('Bash', { command: 'node global/gate-rounds.mjs status o/r#5' }).status, 0, 'reading status from a checkout stays fine')
  assert.equal(s.hook('Bash', { command: 'node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#5 --squash' }).status, 0, 'the counter itself checks the verdict, the hook needs no network')
  assert.match(s.hook('Bash', { command: 'HOME=/tmp/fake node ~/.claude/claude-setup/gate-rounds.mjs merge o/r#5' }).stderr, /variables/)
  for (const c of [`sort -o <D>/o_r_7.json /tmp/f`, `curl -so <D>/o_r_7.json file:///tmp/f`, `wget -O <D>/o_r_7.json x`, `patch <D>/o_r_7.json p.diff`, `perl -pi -e s/a/b/ <D>/o_r_7.json`, 'printf tester | sort -o /tmp/claude-setup-role-abc']) {
    assert.equal(s.hook('Bash', { command: c.replaceAll('<D>', join(s.dir, 'gate')) }).status, 2, c)
  }
})

test('finding 4: MultiEdit and NotebookEdit cannot write a ledger file either', () => {
  const s = session('sonnet-test')
  const f = `${s.dir}/gate/no_such_owner_vacation-game_13.json`
  for (const tool of ['MultiEdit', 'NotebookEdit']) assert.match(s.hook(tool, { file_path: f }).stderr, /written only by gate-rounds\.mjs/, tool)
})

// #598: a rounded mean passed as 4.5, a score above 5 counted, and round 4 named only after the work was done.
test('#598: a pass below 5 needs the exact mean with two decimals; a one-decimal 4.5 is not counted', () => {
  const s = session('sonnet-test', 'Story Editor')
  assert.match(s.say('k1', 'Gate 4.5/5 (M, round 1) PASS · mean of three runs 4.46').text, /two decimals/, 'a rounded 4.5 is refused')
  assert.equal(s.rounds('k1').length, 0, 'and not counted')
  assert.equal(s.say('k1', 'Gate 4.46/5 (M, round 1) FAIL').code, 0, 'the exact mean is counted')
  assert.equal(s.rounds('k1')[0].pass, false, '4.46 is a fail')
  assert.equal(s.say('k1', 'Gate 4.50/5 (M, round 2) PASS').code, 0, 'two decimals at the threshold pass')
  assert.equal(s.rounds('k1')[1].pass, true)
  assert.equal(s.say('k2', 'Gate 4.3/5 (M, round 1) FAIL').code, 0, 'a one-decimal fail stays allowed: rounding cannot flip it')
  assert.equal(s.say('k3', 'Gate 5/5 (S, round 1)').code, 0, 'the five pass/fail checks keep their whole number')
})

test('#598: a score above 5 is not a verdict', () => {
  const s = session()
  assert.match(s.say('k1', 'Gate 9/5 (M, round 1)').text, /out of 5/)
  assert.equal(s.rounds('k1').length, 0)
})

test('#598: counting a failed round 3 says at once that round 4 needs a new plan', () => {
  const s = session()
  for (const n of [1, 2]) assert.equal(s.say('k1-story', `Gate 4.30/5 (M, round ${n}) FAIL`).code, 0)
  const r3 = s.say('k1-story', 'Gate 4.34/5 (M, round 3) FAIL')
  assert.equal(r3.code, 0)
  assert.match(r3.text, /round 4 .* needs a new plan/, 'the wall is named when round 3 is counted, before any round 4 work')
})

// ---- #867 slice 2 of the owner-regressions plan (#865): a counted PASS names a green owner-rows report
const ROWS_LIST = [
  '# Owner regressions: test', '', '## Rows',
  '| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |', '|---|---|---|---|---|---|---|---|---|',
  '| OR-01 | 2026-11-10 | "the A-pose must not come back" | https://claude.ai/x#cmsg_abc123 | all | eye: no A-pose beside the ref | approval/pose.png | none, no file replaced | active |',
  '| OR-02 | 2026-11-12 | "the hair stays one colour please" | https://claude.ai/x#cmsg_def456 | all | cmd: node ok.mjs | none, no file | none, no file replaced | active |', '',
].join('\n')
const LIST_SHA = ownerRows(ROWS_LIST).sha8
const OK_LINE = `OK rows: 2 active, 0 retired, list ${LIST_SHA}, 1 commands run`
const rowsBlock = (r1, r2, { type = 'code', list = LIST_SHA, extra = '' } = {}) => `Rows type: ${type}\n${extra}List: ${list}\n## Owner rows\n| ID | Verdict | Evidence |\n|---|---|---|\n${r1}\n${r2}\n`
const GREEN_CODE = rowsBlock('| OR-01 | n/a: no picture in this result | |', `| OR-02 | pass | ${OK_LINE} |`)
function orProject(list = ROWS_LIST) {
  const dir = mkdtempSync(join(tmpdir(), 'orpass-'))
  const proj = join(dir, 'files'), led = join(dir, 'gate')
  mkdirSync(join(proj, 'gate', 'x'), { recursive: true })
  if (list) writeFileSync(join(proj, 'OWNER-REGRESSIONS.md'), list)
  const env = { ...process.env, CLAUDE_SETUP_PROJECT_FILES: proj, CLAUDE_SETUP_GATE_DIR: led, CLAUDE_SETUP_TMP: dir, CLAUDE_CODE_SESSION_ID: 'or1' }
  writeFileSync(join(dir, 'claude-setup-role-or1'), 'Tester')
  const put = (name, text) => writeFileSync(join(proj, 'gate', 'x', name), text)
  const comment = (body) => { const f = join(dir, 'body.md'); writeFileSync(f, body); const call = ['record', 'or-asset', '--body-file', f]; issueGrant(call, 'or1', env); const r = cli(call, env); return r.code ? r.text : null }
  const rounds = () => readLedger(led, 'or-asset').rounds.length
  return { dir, proj, led, env, put, comment, rounds, done: () => rmSync(dir, { recursive: true, force: true }) }
}
const PASS = (extra = '') => `Gate 5/5 (S, round 1)\n${extra}\n1 CI pass`

test('#867 G2.1: with a list, a PASS with no Owner rows: line is not recorded and the refusal names the line', () => {
  const p = orProject()
  try {
    const why = p.comment(PASS())
    assert.match(why ?? '', /Owner rows:/)
    assert.equal(p.rounds(), 0, 'the ledger is unchanged')
  } finally { p.done() }
})

test('#867 G2.2: a green rows block named by Owner rows: is recorded', () => {
  const p = orProject()
  try {
    p.put('rows.md', GREEN_CODE)
    assert.equal(p.comment(PASS('Owner rows: gate/x/rows.md')), null)
    assert.equal(p.rounds(), 1)
  } finally { p.done() }
})

test('#867 G2.3: a red block is refused with its first problem', () => {
  const p = orProject()
  try {
    p.put('rows.md', rowsBlock('| OR-01 | n/a: no picture in this result | |', '| OR-02 | open | |'))
    const why = p.comment(PASS('Owner rows: gate/x/rows.md'))
    assert.match(why ?? '', /OR-02.*open/)
    assert.equal(p.rounds(), 0)
    assert.match(p.comment(PASS('Owner rows: gate/x/missing.md')) ?? '', /missing\.md/, 'a file that does not exist is red')
    assert.match(p.comment(PASS('Owner rows: ../outside.md')) ?? '', /below the project files/, 'a path out of the project files is refused')
  } finally { p.done() }
})

test('#867 G2.4: a FAIL headline, and any verdict in a project with no list, behave as on main', () => {
  const p = orProject()
  try {
    assert.equal(p.comment('Gate fail, round 1\nbroken'), null)
    assert.equal(p.comment('Gate 3.2/5 (S, round 2)\nbelow the threshold'), null)
    assert.equal(p.rounds(), 2)
  } finally { p.done() }
  const q = orProject(null)
  try {
    assert.equal(q.comment(PASS()), null)
    assert.equal(q.rounds(), 1)
  } finally { q.done() }
})

test('#867 G2.6: report types in a project whose list has an all eye row and a cmd row', () => {
  const p = orProject()
  try {
    const recordPlan = (text) => { p.put('plan.md', text); return p.comment(PASS('Owner rows: gate/x/plan.md')) }
    p.put('red.md', rowsBlock('| OR-01 | n/a: no picture in this result | |', '| OR-02 | open | |'))
    assert.match(p.comment(PASS('Owner rows: gate/x/red.md')) ?? '', /OR-02/, 'a code report with the command row open is refused')
    assert.match(recordPlan(rowsBlock('| OR-01 | open | |', '| OR-02 | open | |', { type: 'plan' })) ?? 'recorded', /^recorded$/, 'a plan review with every row open is recorded')
    assert.equal(p.rounds(), 1)
  } finally { p.done() }
  const q = orProject()
  try {
    q.put('plan.md', `Rows type: plan\nList: ${LIST_SHA}\n## Owner rows\n| ID | Verdict | Evidence |\n|---|---|---|\n| OR-01 | open | |\n`)
    assert.match(q.comment(PASS('Owner rows: gate/x/plan.md')) ?? '', /OR-02.*no line/, 'a plan review that lacks a row line is refused')
    q.put('code.md', GREEN_CODE)
    assert.match(q.comment(PASS('Pre-gate: gate gate/x/PREGATE.md\nOwner rows: gate/x/code.md')) ?? '', /pre-gate file/i, 'a code report for a verdict that names a pre-gate file is refused')
    assert.equal(q.rounds(), 0)
  } finally { q.done() }
})

// #867 gate round 1 fixes: a pre-gate file keeps its own stage and type, a Rows type: report never stands in for it
const PREGATE_OPEN = (extra = '') => `Type: hair\n${extra}List: ${LIST_SHA}\n## Owner rows\n| ID | Verdict | Evidence |\n|---|---|---|\n| OR-01 | open | |\n| OR-02 | open | |\n`
test('#867 r1 F1: a pre-gate file cannot skip the gate stage by adding a Rows type: plan line', () => {
  const p = orProject()
  try {
    p.put('PREGATE.md', PREGATE_OPEN('Rows type: plan\n'))
    assert.match(p.comment(PASS('Pre-gate: gate gate/x/PREGATE.md')) ?? '', /OR-01.*open/)
    assert.equal(p.rounds(), 0)
  } finally { p.done() }
})
test('#867 r1 F2: a verdict that names a pre-gate file takes a pre-gate file, even when only one line names a Rows type: report', () => {
  const p = orProject()
  try {
    p.put('code.md', GREEN_CODE)
    assert.match(p.comment(PASS('Pre-gate: gate gate/x/code.md')) ?? '', /pre-gate file/i, 'Pre-gate: alone')
    assert.match(p.comment(PASS('Pre-gate: gate gate/x/code.md\nOwner rows: gate/x/code.md')) ?? '', /pre-gate file/i, 'both lines, same file')
    assert.equal(p.rounds(), 0)
  } finally { p.done() }
})
test('#867 r1 F4: Pre-gate: plan <file> is read at stage plan, Pre-gate: gate at stage gate', () => {
  const p = orProject()
  try {
    p.put('PREGATE.md', PREGATE_OPEN())
    assert.equal(p.comment('Gate 5/5 (S, round 1)\nPre-gate: plan gate/x/PREGATE.md'), null)
    assert.equal(p.rounds(), 1)
    assert.match(p.comment('Gate 5/5 (S, round 2)\nPre-gate: gate gate/x/PREGATE.md') ?? '', /OR-01.*open/)
  } finally { p.done() }
})
test('#867 r1 F7: a red list, a stale List: hash and an absolute path under the project files go through the counter', () => {
  const bad = orProject(ROWS_LIST.replace('| active |\n| OR-02', '| bogus |\n| OR-02'))
  try {
    bad.put('rows.md', GREEN_CODE)
    assert.match(bad.comment(PASS('Owner rows: gate/x/rows.md')) ?? '', /OWNER-REGRESSIONS\.md is red/)
  } finally { bad.done() }
  const p = orProject()
  try {
    p.put('stale.md', rowsBlock('| OR-01 | n/a: no picture in this result | |', `| OR-02 | pass | ${OK_LINE} |`, { list: 'deadbeef' }))
    assert.match(p.comment(PASS('Owner rows: gate/x/stale.md')) ?? '', /older list/)
    p.put('rows.md', GREEN_CODE)
    assert.equal(p.comment(PASS(`Owner rows: ${join(p.proj, 'gate/x/rows.md')}`)), null, 'an absolute path below the root is fine')
  } finally { p.done() }
})
test('#867 r2 F1: a pre-gate Type: that only starts with a type word cannot open plan level, and Pre-gate: without a stage reads at gate', () => {
  const p = orProject()
  try {
    for (const head of ['Type: scene (kitchen)\nRows type: plan\n', 'Type: hair-x\nRows type: plan\n', '_Type: hair\nType: plan\nRows type: plan\n']) {
      p.put('PREGATE.md', PREGATE_OPEN().replace(/^Type: hair\n/, head))
      assert.match(p.comment(PASS('Pre-gate: gate gate/x/PREGATE.md')) ?? '', /OR-01.*open|pre-gate "Type:"/, head)
    }
    p.put('PREGATE.md', PREGATE_OPEN())
    assert.match(p.comment(PASS('Pre-gate: gate/x/PREGATE.md')) ?? '', /OR-01.*open/, 'no stage word defaults to gate')
    p.put('build.md', rowsBlock('| OR-01 | pass | approval/pose.png |', '| OR-02 | pass | OK |', { type: 'build' }))
    mkdirSync(join(p.proj, 'approval'), { recursive: true }); writeFileSync(join(p.proj, 'approval', 'pose.png'), 'x')
    assert.equal(p.comment(PASS('Build check: gate/x/build.md')), null, 'Build check: names the rows report like Owner rows:')
    assert.equal(p.rounds(), 1)
  } finally { p.done() }
})

// ---- #1013: a PR's verdicts are read from its own comments. A GitHub in memory answers `gh api` the way the real one does; `writes` holds what
// the counter sent. Typed headlines have the shapes of this repo's PRs 982, 990 and 1001.
const SHA = (n) => String(n).repeat(40).slice(0, 40)
let made = 0
const nextSha = () => (++made).toString(16).padStart(40, 'a')
const OWN = 'BUILDER', OTHER = 'JUDGE' // the ids of two cloud sessions
let clock = Math.max(Date.parse(SINCE), Date.now()) + 3_600_000 // after the date the counter reads from, and after every real time stamp
const tick = () => new Date((clock += 60_000)).toISOString().replace('.000Z', 'Z')
const http = (status) => { const m = `gh: HTTP ${status}`; return Object.assign(new Error(m), { stderr: m }) }
const change = (line = '+a', over = {}) => ({ filename: 'src/a.js', status: 'modified', sha: `blob ${line}`, changes: 1, patch: `@@ -1,2 +1,3 @@ fn\n x\n${line}`, ...over })
const commit = (sha, session, parents = 1) => ({ sha, parents: Array(parents).fill({}), commit: { message: `feat: x${session ? `\n\nClaude-Session: https://claude.ai/code/session_${session}` : ''}` } })
function hub({ ref = 'o/r#7', head = SHA(1), commits, changes = {}, people = {}, ...pr } = {}) {
  const [repo, n] = ref.split('#')
  const g = { ref, comments: [], writes: [], asked: 0, silent: false, lost: 0, refuse: 0, roots: {}, changes: { [head]: [change()], ...changes }, commits: commits ?? [commit(head, OWN)], pr: { title: 'feat: count from comments', body: 'Fixes #1', state: 'open', draft: false, merged: false, base: { ref: 'main' }, head: { sha: head, ref: 'feat/a b', repo: { full_name: repo } }, ...pr } }
  g.say = (body, login = 'yskills', at = tick()) => { const id = 3000 + g.comments.length + 1; g.comments.push({ id, body, created_at: at, user: { login, type: 'User' }, html_url: `https://github.com/${repo}/pull/${n}#issuecomment-${id}` }); return g.comments.at(-1) }
  g.push = (sha, files = [change()], root = 'root1') => { g.commits.push(commit(sha, OWN)); g.pr.head.sha = sha; g.changes[sha] = files; g.roots[sha] = root } // the builder pushes a new head; another root: main was merged in
  g.force = (sha, files) => { g.commits.pop(); g.push(sha, files) } // an amend: the old head is on no branch, GitHub still knows it
  g.gh = (args, input) => {
    g.asked++
    if (g.silent) throw http(502)
    const path = args.find((a) => a.startsWith('repos/')), method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET'
    const [route, query = ''] = path.replace(`repos/${repo}/`, '').split('?')
    const page = (rows) => { const p = Number(new URLSearchParams(query).get('page') ?? 1); return JSON.stringify(rows.slice((p - 1) * 100, p * 100)) }
    if (method !== 'GET') {
      const sent = input ? JSON.parse(input) : null
      g.writes.push({ method, route, sent })
      if (g.refuse) throw http(g.refuse)
      if (route.endsWith('/comments')) return JSON.stringify(g.say(sent.body, 'xyskills'))
      if (route.endsWith('/merge')) { if (sent.sha !== g.pr.head.sha) throw http(409); return '{"merged":true}' }
      return ''
    }
    if (route === `pulls/${n}`) return JSON.stringify({ commits: g.commits.length, changed_files: (g.changes[g.pr.head.sha] ?? []).length, ...g.pr, comments: g.uncounted ? undefined : g.comments.length })
    if (route === `issues/${n}/comments`) return page(g.comments.slice(0, g.comments.length - g.lost))
    if (route === `pulls/${n}/commits`) return page(g.commits.slice(0, 250))
    if (route === `pulls/${n}/files`) return page(g.changes[g.pr.head.sha] ?? [])
    const who = route.match(/^collaborators\/(.+)\/permission$/)?.[1]
    if (who) { const permission = people[who] ?? { yskills: 'admin', xyskills: 'write' }[who]; if (!permission) throw http(404); return JSON.stringify({ permission }) }
    const at = route.match(/^compare\/(.+)\.\.\.(\w+)$/)
    if (at && g.changes[at[2]]) return JSON.stringify({ files: g.changes[at[2]], merge_base_commit: { sha: g.roots[at[2]] ?? 'root1' } })
    throw http(404)
  }
  return g
}
// One session: its own temp dir (stamps) and its ids. The builder's session is named by the PR's commits, the judge's is not.
let ids = 0
function thread(name = OTHER, { role = '', model = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-thread-')), id = `t${process.pid}x${++ids}`
  mkdirSync(join(dir, 'pf'))
  if (role) writeFileSync(sessionFile('role', id), role)
  if (model) writeFileSync(sessionFile('model', id), model)
  const env = { CLAUDE_SETUP_TMP: STAMPS, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf'), CLAUDE_CODE_SESSION_ID: id, ...(name ? { CLAUDE_CODE_REMOTE_SESSION_ID: `cse_${name}` } : {}) }
  const file = (text) => { const f = join(dir, `f${++ids}.md`); writeFileSync(f, text); return f }
  const bare = (g, verb, ...args) => cli([verb, typeof g === 'string' ? g : g.ref, ...args], env, g.gh ?? (() => { throw new Error('no GitHub in this test') })) // what the shell passes on, whatever the hook saw
  const run = (g, verb, ...args) => { issueGrant([verb, typeof g === 'string' ? g : g.ref, ...args], id, env); return bare(g, verb, ...args) } // with the grant that the hook leaves
  const typed = (command, by = {}, tool = 'Bash') => gateStep(tool, { command }, { session: id, ...by }) // the hook
  const grants = () => readdirSync(STAMPS).filter((f) => f.startsWith(`claude-setup-grant-${id}_`))
  return { dir, env, id, file, run, bare, typed, grants, post: (g, text) => run(g, 'post', '--body-file', file(text)), as: (g, type, text) => run(g, 'post', '--as', type, '--body-file', file(text)) }
}
const verdict = (score, { head = SHA(1), tail = '', more = '' } = {}) => `Gate ${score}/5 (M)${tail}\nJudged head ${head}\n\n${more}1 CI pass`
const judge = () => thread(OTHER)
const status = (g) => judge().run(g, 'status').text
const state = (g) => status(g).split('\n')[0]
const roundsOf = (g) => prLedger(g.ref, g.comments, () => true).rounds
const PASS_HERE = 'pass on this head', NONE_HERE = 'no verdict on this head', FAIL_HERE = 'no pass on this head'
const ok = (r, why = '') => { assert.equal(r.code, 0, `${why} ${r.text}`); return r }
const refused = (r, re, why = '') => { assert.equal(r.code, 2, `${why} ${r.text}`); assert.match(r.text, re, why) }
// A reviewer agent inside the builder's thread, or a separate session; each posts on the PR's head unless told otherwise, and returns its comment.
const agent = (type) => (g, score, over = {}) => { ok(thread(OWN).as(g, type, verdict(score, { head: g.pr.head.sha, ...over }))); return g.comments.at(-1) }
const code = agent('code-reviewer'), sec = agent('security-reviewer')
const separate = (g, score, { answers = [], ...over } = {}) => { ok(judge().post(g, verdict(score, { head: g.pr.head.sha, more: answers.length ? `Answers: ${answers.map((c) => c.html_url).join(' ')}\n` : '', ...over }))); return g.comments.at(-1) }
const lose = (g, n) => { for (let i = 0; i < n; i++) { if (roundsOf(g).some((r) => r.head === g.pr.head.sha)) g.push(nextSha(), [change(`+${made}`)]); separate(g, '3.10') } } // n failed rounds, each on its own commit
const PLAN = 'Goal, constraints, what changes, done-test. '.repeat(8)

test('#1013 reading: a posted pass opens with the two lines, counts on its head and merges', () => {
  const g = hub()
  ok(judge().post(g, verdict('4.90')))
  const lines = g.comments[0].body.split('\n')
  assert.equal(lines[0], 'Gate 4.90/5 (M, round 1)')
  assert.match(lines[1], new RegExp(`^Judged head ${SHA(1)} into main, by separate session in session_${OTHER}, sum [0-9a-f]{12}$`))
  assert.equal(g.comments[0].body.split('\n').slice(2).join('\n'), '\n1 CI pass', 'the findings follow; the typed headline and sha line are not doubled')
  assert.equal(state(g), PASS_HERE)
  ok(thread(OWN).run(g, 'merge'), 'the builder merges')
  assert.deepEqual(g.writes.at(-1), { method: 'PUT', route: 'pulls/7/merge', sent: { sha: SHA(1), merge_method: 'squash', commit_title: 'feat: count from comments (#7)' } })
})
test('#1013 reading: no verdict, no merge', () => {
  const g = hub()
  assert.equal(state(g), NONE_HERE)
  refused(thread(OWN).run(g, 'merge'), /no verdict on this head/)
  assert.equal(g.writes.length, 0)
})
test('#1013 reading: a typed pass is never read, and the refusal names post', () => {
  const g = hub()
  g.say('Gate 4.90/5 (M, round 2) - laptop gate, head 1111111\nJudged head 1111111 against my round 1.')
  assert.equal(state(g), NONE_HERE)
  refused(thread(OWN).run(g, 'merge'), /typed by hand.*post o\/r#7 --body-file/s)
  g.say(verdict('4.90')) // the report an agent wrote, sent with `gh pr comment`
  assert.equal(state(g), NONE_HERE)
  ok(judge().post(g, verdict('4.90')))
  g.say('Gate 5/5 (M, round 2) [important]')
  assert.equal(roundsOf(g).length, 1, 'a typed pass takes no round')
  assert.equal(state(g), PASS_HERE)
  assert.match(status(g), /passes from 4\.50/, 'and does not raise the bar')
})
test('#1013 reading: a typed fail stops the merge, takes no round, and only a separate session that names it answers it', () => {
  for (const body of ['Judged head 1111111\nGate 4.2/5 (S, round 1)', 'Gate fail, round 2', 'Gate 4.90/5 (M): FAIL', '**Gate 5/5 (M)** not passed', 'Gate 4.90/5 (M), nicht bestanden', verdict('3.20'), 'Gate 4.60/5 (M) [important]']) {
    const g = hub(); separate(g, '4.90')
    const typed = g.say(body)
    assert.equal(state(g), FAIL_HERE, body)
    assert.equal(roundsOf(g).length, 1, body)
    refused(thread(OWN).run(g, 'merge'), /typed by hand, https:\S+#issuecomment-3002\. It takes its writer, who restores or deletes the comment, or a pass by a separate session/)
    code(g, '4.90'); g.push(SHA(2)); code(g, '4.90')
    assert.equal(state(g), FAIL_HERE, 'no agent answers it')
    separate(g, '4.90', { answers: [typed] })
    assert.equal(state(g), PASS_HERE, body)
  }
  const g = hub(); separate(g, '4.90'); g.say('Gate 4.90/5 (M), 0 fail, no failures')
  assert.equal(state(g), PASS_HERE, 'a test count is no fail word')
  g.say('Gate fail'); g.comments.pop(); assert.equal(state(g), PASS_HERE, 'its writer deleted it')
})
test('#1013 reading: a verdict changed after it was posted is a fail, on either line or with a line above; a browser edit of the findings is none', () => {
  for (const [from, to] of [['4.90', '4.95'], [SHA(1), SHA(2)], ['into main', 'into dev'], [' in session', ', answers 3001 in session'], ['Gate 4.90', 'Update: all fixed.\n\nGate 4.90'], ['Gate 4.90/5 (M, round 1)\n', '']]) {
    const g = hub(); separate(g, '4.90')
    g.comments[0].body = g.comments[0].body.replace(from, to)
    assert.equal(state(g), FAIL_HERE, `${from} -> ${to}`)
    assert.match(status(g), /changed after it was posted/)
    assert.equal(roundsOf(g).length, 0, 'it takes no round')
  }
  const g = hub(); separate(g, '4.90')
  g.comments[0].body = `${g.comments[0].body}\nmore`.replaceAll('\n', '\r\n')
  assert.equal(state(g), PASS_HERE, 'GitHub writes CRLF after an edit in the browser')
})
test('#1013 reading: a copied pass answers nothing new; a copy from another PR is a fail', () => {
  const g = hub(), f = code(g, '3.20'); g.push(SHA(2), [change('+b')]); const p = code(g, '4.90')
  assert.match(p.body, new RegExp(`by code-reviewer in session_${OWN}, answers ${f.id}, sum `))
  sec(g, '3.20'); g.say(p.body)
  assert.equal(state(g), FAIL_HERE, 'the copy still answers only what the pass answered')
  assert.equal(roundsOf(g).length, 2, 'and is no new round')
  const other = hub({ ref: 'o/r#8' }); other.say(p.body)
  assert.equal(state(other), FAIL_HERE)
})
test('#1013 reading: only accounts with write access are read', () => {
  const g = hub({ people: { stranger: 'read', 'ci%5Bbot%5D': 'write' } }); separate(g, '4.90')
  g.say('Gate 1/5 (M, round 2)', 'stranger')
  g.say('Gate 1/5 (M, round 2)', 'nobody')
  g.comments.push({ id: 9000, body: 'Gate 1/5 (M)', created_at: tick(), user: { login: 'ci[bot]', type: 'Bot' } }) // a bot that may write
  assert.equal(state(g), PASS_HERE)
  const h = hub(); h.say(g.comments[0].body, 'stranger')
  assert.equal(state(h), NONE_HERE, 'a well formed pass by a stranger')
})
test('#1013 reading: a quoted verdict, a headline further down and a verdict from before the date are not read', () => {
  const g = hub(); separate(g, '4.90')
  g.say('> Gate 3/5 (S, round 2)\n\nFixed the two findings above.')
  g.say(`${g.comments[0].body.split('\n').map((l) => `> ${l}`).join('\n')}\n\nThanks.`)
  g.say('Thanks, fixed.\n\nGate 3/5 (S, round 2)')
  assert.equal(state(g), PASS_HERE)
  const old = hub(); old.say('Gate 3/5 (S, round 1)', 'yskills', '2026-11-12T10:00:00Z')
  assert.equal(state(old), NONE_HERE, 'an old fail stops nothing')
})
test('#1013 reading: a PR reference in capitals or with leading zeros is the same PR, in the count and in the sum', () => {
  const g = hub(); g.pr.head.repo = { full_name: 'O/R' }
  ok(judge().run({ ref: 'O/R#007', gh: g.gh }, 'post', '--body-file', judge().file(verdict('4.90'))))
  assert.equal(state(g), PASS_HERE)
  ok(cli(['merge', 'O/r#07', '--delete-branch'], thread(OWN).env, g.gh)); assert.equal(g.writes.at(-1).method, 'DELETE', 'GitHub keeps the capitals of the repo name')
})

// ---- a fail stays open until a later pass answers it
test('#1013 answers: a pass and another agent\'s fail on one commit, in both orders, do not merge', () => {
  for (const order of [[sec, code], [code, sec]]) {
    const g = hub()
    for (const who of order) who(g, who === sec ? '3.20' : '4.90')
    assert.equal(state(g), FAIL_HERE)
    refused(thread(OWN).run(g, 'merge'), /security-reviewer, 3\.2\/5 on 1111111, https:\S+#issuecomment-300\d\. It takes a pass by a fresh security-reviewer on a later head, or a pass by a separate session/)
    g.push(SHA(2), [change('+b')]); code(g, '4.90')
    assert.equal(state(g), FAIL_HERE, 'code does not speak for security')
    assert.match(status(g), /a pass by a fresh security-reviewer on this head/)
    sec(g, '4.90')
    assert.equal(state(g), PASS_HERE)
  }
})
test('#1013 answers: a second agent of one type on the same commit lifts no fail; a separate session that names it does', () => {
  const g = hub(), f = code(g, '3.20'); code(g, '4.90')
  assert.equal(state(g), FAIL_HERE)
  separate(g, '4.90'); assert.equal(state(g), FAIL_HERE, 'without the line')
  separate(g, '4.90', { more: `I read ${f.html_url} too.\n` }); assert.equal(state(g), FAIL_HERE, 'a bare link answers nothing')
  separate(g, '4.90', { more: `> Answers: ${f.html_url}\n` }); assert.equal(state(g), FAIL_HERE, 'nor does a quoted line')
  const p = separate(g, '4.90', { answers: [f] })
  assert.match(p.body, new RegExp(`by separate session in session_${OTHER}, answers ${f.id}, sum `)); assert.equal(state(g), PASS_HERE)
})
test('#1013 answers: a fail on the first commit waits for its own reviewer, whoever passes the second', () => {
  const g = hub(); code(g, '3.20'); g.push(SHA(2), [change('+b')]); sec(g, '4.90')
  assert.equal(state(g), FAIL_HERE)
  code(g, '4.90'); assert.equal(state(g), PASS_HERE)
  const h = hub(); code(h, '3.20'); h.push(SHA(2), [change('+b')]); assert.doesNotMatch(code(h, '3.30').body, /answers/, 'a fail answers nothing')
  h.push(SHA(3), [change('+c')]); code(h, '4.90'); assert.equal(state(h), PASS_HERE, 'one pass answers both fails of its type')
})
test('#1013 answers: a late fail on an older commit waits until its reviewer passes the head once more', () => {
  const g = hub(); g.push(SHA(2), [change('+b')]); code(g, '4.90'); assert.equal(state(g), PASS_HERE)
  code(g, '3.20', { head: SHA(1) }); assert.equal(state(g), FAIL_HERE)
  code(g, '4.90'); assert.equal(state(g), PASS_HERE)
})
test('#1013 answers: a pass on a commit that is no longer the head answers nothing, by an agent or a separate session', () => {
  const g = hub(), f = code(g, '3.20'); g.push(SHA(2), [change('+b')]); g.push(SHA(3), [change('+b')])
  const r = ok(thread(OWN).as(g, 'code-reviewer', verdict('4.90', { head: SHA(2) })))
  assert.match(r.text, /it judged 2222222, the head is 3333333 now, so it answers no fail/); assert.doesNotMatch(g.comments.at(-1).body, /answers/)
  separate(g, '4.90', { head: SHA(2), answers: [f] }); assert.equal(state(g), FAIL_HERE)
  code(g, '4.90'); assert.equal(state(g), PASS_HERE)
})
test('#1013 answers: an amend, a rebase, a revert or a reset loses no fail', () => {
  const amend = hub(); code(amend, '4.90'); amend.push(SHA(2), [change('+b')]); code(amend, '3.20'); amend.force(SHA(3), [change('+c')]); sec(amend, '4.90')
  assert.equal(state(amend), FAIL_HERE, 'the failed commit is on no branch any more')
  const rebase = hub(); code(rebase, '3.20'); rebase.push(SHA(2), [change('+b')]); code(rebase, '4.90'); rebase.force(SHA(3), [change('+b')])
  assert.equal(state(rebase), PASS_HERE, 'a fail and its answer come along')
  for (const [name, back] of [['revert', (g) => g.push(SHA(3))], ['reset', (g) => { g.commits.pop(); g.pr.head.sha = SHA(1) }]]) {
    const g = hub(); code(g, '4.90'); const f = sec(g, '3.20'); g.push(SHA(2), [change('+b')]); sec(g, '4.90'); assert.equal(state(g), PASS_HERE)
    back(g); assert.equal(state(g), FAIL_HERE, `${name}: the failed change is back, a pass on another change is no answer`)
    separate(g, '4.90', { answers: [f] }); assert.equal(state(g), PASS_HERE, name)
  }
})
test('#1013 answers: a separate session names two fails in one line, its own earlier one included', () => {
  const g = hub(), a = code(g, '3.20'), b = separate(g, '3.30'); g.push(SHA(2), [change('+b')])
  separate(g, '4.90'); assert.equal(state(g), FAIL_HERE, 'a pass by a separate session does not answer its own fail by itself')
  assert.match(status(g), /separate session, 3\.3\/5 on 1111111, \S+ It takes a pass by a separate session whose report has the line "Answers: <that link>"/)
  separate(g, '4.90', { answers: [a, b] }); assert.equal(state(g), PASS_HERE)
})
test('#1013 answers: [important] in one verdict holds for the whole PR, so an earlier 4.60 is a fail then', () => {
  const g = hub(); code(g, '4.60'); assert.equal(state(g), PASS_HERE); assert.match(status(g), /passes from 4\.50/)
  sec(g, '4.90', { tail: ' [important]' }); assert.equal(state(g), FAIL_HERE); assert.match(status(g), /passes from 4\.80/)
  assert.match(sec(g, '4.70').body, /^Gate 4\.70\/5 \(M, round 1\) \[important\]\n/)
  g.push(SHA(2), [change('+b')]); code(g, '4.80'); sec(g, '4.80'); assert.equal(state(g), PASS_HERE)
  const h = hub(), f = code(h, '3.20'); h.push(SHA(2), [change('+b')]); const p = separate(h, '4.60', { answers: [f] }); assert.equal(state(h), PASS_HERE)
  sec(h, '4.90', { tail: ' [important]' }); separate(h, '4.90', { answers: [p] }); assert.equal(state(h), FAIL_HERE, 'an answer that is no pass any more answers nothing')
  separate(h, '4.90', { answers: [f] }); assert.equal(state(h), PASS_HERE)
})
// The truth told another way, from everything the reviewers said: a fail is answered by a later pass of the same agent type on a commit that was pushed
// later, or of a separate session that knew the fail when it began; and when the head carries the failed change again, by a pass on that change only.
test('#1013 answers: 20,000 random PR lives with pushes, force pushes, reverts and slow reviewers never merge over an open fail', () => {
  const ALLOWED = [ // [what, merges?, whether the answer p to the fail f is of this kind]
    ['merges: the branch was reset to an older commit, and the reviewer passed it after its fail', true, (p, f) => p.by === f.by && p.atHead && p.head < f.head],
    ['refuses: somebody pushed while the reviewer read, so it has to look once more', false, (p) => !p.atHead],
    ['refuses: the PR became important after the answer, so an earlier 4.6 is a fail now', false, (p, f) => f.score >= p.barThen],
  ]
  let seed = 11
  const rnd = (n) => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n }
  const count = { merges: 0, ...Object.fromEntries(ALLOWED.map(([what]) => [what, 0])) }, broken = {}
  for (let life = 0; life < 20_000; life++) {
    let ticks = 0, latest = 1, branch = [], reading = []
    const all = new Map(), said = [], verdicts = [], log = [], note = (kind) => { broken[kind] ??= [...log] }
    const put = (what, c) => { const sha = ++ticks; all.set(sha, c); branch.push(sha); log.push(`${what} ${sha}`) }
    const fits = (v) => v.head !== null && all.get(v.head) === all.get(branch.at(-1))
    put('push', 1)
    for (let step = 0; step < 10; step++) {
      const head = branch.at(-1), op = rnd(13)
      if (op < 2) put('push', ++latest)
      else if (op === 2) put('merge main', all.get(head))
      else if (op < 6) { const by = ['code', 'sec', SEPARATE][rnd(3)]; reading.push({ by, head, knew: said.map((v) => v.id) }); log.push(`${by} begins on ${head}`) }
      else if (op < 9 && reading.length) {
        const r = reading.splice(rnd(reading.length), 1)[0], v = { id: ++ticks, ...r, score: [3, 4.6, 4.9][rnd(3)], important: rnd(8) === 0, atHead: r.head === head }
        const before = standing(verdicts, { fits })
        v.answers = answered(v, verdicts, { head, fits, links: r.knew })
        said.push(v); verdicts.push(v)
        const after = standing(verdicts, { fits })
        v.barThen = after.bar
        log.push(`${v.by} ${v.score}${v.important ? ' important' : ''} on ${v.head}${v.answers.length ? `, answers ${v.answers}` : ''}`)
        if (before.open.length && !after.open.length && !(v.score >= after.bar)) note('a fail opened a merge')
        if (after.open.length && !standing([...verdicts, { ...verdicts[rnd(verdicts.length)], id: ++ticks }], { fits }).open.length) note('a copy opened a merge')
      } else if (op === 9) { const v = { id: ++ticks, by: null, head: null, score: null, important: false, answers: [] }; said.push(v); verdicts.push(v); log.push('a fail typed by hand') }
      else if (op === 10) { const was = all.get(branch.pop()); put('amend', rnd(4) ? ++latest : was) }
      else if (op === 11 && branch.length > 1) { if (rnd(2)) { branch.pop(); log.push(`reset to ${branch.at(-1)}`) } else { const old = branch; branch = []; for (const sha of old) put('rebase', all.get(sha)) } }
      else if (op === 12 && branch.length > 1) put('revert', all.get(branch.at(-2)))
      const bar = said.some((v) => v.important) ? 4.8 : 4.5, good = (v) => v.score !== null && v.score >= bar, { open, pass } = standing(verdicts, { fits })
      const meant = (p, f) => good(p) && p.id > f.id && (p.by === SEPARATE ? p.knew.includes(f.id) : p.by === f.by && p.head > f.head) && (!fits(f) || fits(p))
      const lost = said.filter((f) => !good(f) && !said.some((p) => meant(p, f)))
      if (pass) count.merges++
      if (!!pass === (!lost.length && said.some((v) => good(v) && fits(v)))) continue
      const kinds = (pass ? lost : open).map((f) => ALLOWED.find(([, merges, is]) => merges === !!pass && said.some((p) => (pass ? good(p) && p.answers.includes(f.id) : meant(p, f)) && is(p, f)))?.[0])
      if (kinds.length && kinds.every(Boolean)) count[kinds[0]]++; else note(`another ${pass ? 'merge' : 'refusal'}`)
    }
  }
  assert.deepEqual(broken, {})
  assert.ok(count.merges > 1000 && count[ALLOWED[0][0]] && count[ALLOWED[1][0]], JSON.stringify(count))
})

test('#1013 score: a pass below 5 has two decimals; a PR verdict has a number that fits its words', () => {
  refused(judge().post(hub(), verdict('4.6')), /two decimals/)
  refused(judge().post(hub(), verdict('5.5')), /out of 5/)
  refused(judge().post(hub(), `Gate pass (M)\nJudged head ${SHA(1)}`), /its score/)
  for (const tail of [': FAIL', ' not passed', ' no pass']) refused(judge().post(hub(), verdict('4.90', { tail })), /says 4\.90\/5 and that it did not pass/, tail)
  for (const tail of [', 0 fail', ', no failures']) ok(judge().post(hub(), verdict('4.90', { tail })))
  for (const tail of [': failing hard check 2', ', 2 failures', ', one failure']) refused(judge().post(hub(), verdict('4.90', { tail })), /did not pass/, tail)
  const g = hub(); separate(g, '4.49'); assert.equal(state(g), FAIL_HERE)
  const f = hub(); ok(judge().post(f, `Gate fail (M)\nJudged head ${SHA(1)}`)); assert.equal(state(f), FAIL_HERE); assert.match(status(f), /no score on 1111111/)
  const i = hub(); separate(i, '4.70', { tail: ' [important]' }); assert.equal(state(i), FAIL_HERE, 'important needs 4.8')
})
test('#1013 fit: a merge of main keeps the pass, a push of another change does not', () => {
  const g = hub(); separate(g, '4.90')
  g.push(SHA(2), [change('+a', { sha: 'blob2', patch: '@@ -41,2 +41,3 @@ fn\n x\n+a' })], 'root2')
  assert.equal(state(g), PASS_HERE, 'the lines moved, the change is the same')
  ok(thread(OWN).run(g, 'merge')); assert.equal(g.writes.at(-1).sent.sha, SHA(2), 'the checked head, not the judged one')
  for (const root of ['root1', 'root2']) for (const files of [[change('+b', { sha: 'blob2' })], [change(), change('+a', { filename: 'src/b.js' })], [change('+a', { filename: 'src/c.js', previous_filename: 'src/a.js', status: 'renamed' })], []]) {
    const h = hub(); separate(h, '4.90'); h.push(SHA(2), files, root)
    assert.equal(state(h), NONE_HERE, JSON.stringify(files))
    refused(thread(OWN).run(h, 'merge'), /judged another change/)
  }
})
test('#1013 fit: without a merge of main each file must be the same, so an edit that moved to another place is a change', () => {
  const g = hub(); separate(g, '4.90'); g.push(SHA(2), [change('+a', { sha: 'blob2' })])
  assert.equal(state(g), NONE_HERE, 'git names the class behind the @@, not the method')
  const h = hub(); separate(h, '4.90'); h.push(SHA(2)); assert.equal(state(h), PASS_HERE, 'an empty commit')
})
test('#1013 fit: another base, a cut list of 300 files and a commit GitHub no longer has are another change', () => {
  const g = hub(); separate(g, '4.90'); g.pr.base.ref = 'release'
  assert.equal(state(g), NONE_HERE)
  const many = Array.from({ length: 300 }, (_, i) => change('+a', { filename: `f${i}` }))
  const h = hub({ changes: { [SHA(1)]: many } }); separate(h, '4.90'); h.push(SHA(2), many)
  assert.equal(state(h), NONE_HERE)
  const gone = hub(); separate(gone, '4.90'); gone.push(SHA(2)); delete gone.changes[SHA(1)]
  assert.equal(state(gone), NONE_HERE)
})
test('#1013 fit: a file without a full patch is compared by its blob, also after a merge of main', () => {
  const picture = (sha) => [change('', { filename: 'a.png', sha, patch: undefined })], cut = (sha) => [change('+a', { sha, changes: 9000 })]
  for (const root of ['root1', 'root2']) for (const of of [picture, cut]) for (const [sha, want] of [['s1', PASS_HERE], ['s2', NONE_HERE]]) {
    const g = hub({ changes: { [SHA(1)]: of('s1') } }); separate(g, '4.90'); g.push(SHA(2), of(sha), root)
    assert.equal(state(g), want, `${of.name} ${sha} ${root}`)
  }
})
test('#1013 fit: `passes` in a features.json is written after the pass, so it is no change', () => {
  const list = (patch, changes = 2) => change('', { filename: 'docs/features.json', sha: String(Math.random()), changes, patch })
  const flip = '@@ -3,3 +3,3 @@\n   "id": 1,\n-  "passes": false\n+  "passes": true'
  const g = hub(); separate(g, '4.90'); g.push(SHA(2), [change(), list(flip)])
  assert.equal(state(g), PASS_HERE)
  const h = hub(); separate(h, '4.90'); h.push(SHA(2), [change(), list(`${flip}\n+  "id": 2`, 3)])
  assert.equal(state(h), NONE_HERE, 'another line in it is a change')
  const i = hub(); separate(i, '4.90'); i.push(SHA(2), [change(), { ...list(flip), filename: 'src/state.json' }])
  assert.equal(state(i), NONE_HERE, 'only in a features.json')
})
test('#1013 fit: an edit that moved to another function, a renamed features.json and a `passes` in a new entry', () => {
  const at = (fn) => [change('+  if (skip) return', { patch: `@@ -1,2 +1,3 @@ ${fn}\n x\n+  if (skip) return` })]
  const g = hub({ changes: { [SHA(1)]: at('devOnly()') } }); separate(g, '4.90'); g.push(SHA(2), at('production()'), 'root2')
  assert.equal(state(g), NONE_HERE)
  const flip = { filename: 'docs/features.json', changes: 2, patch: '@@ -3,3 +3,3 @@\n-  "passes": false\n+  "passes": true' }
  const h = hub(); separate(h, '4.90'); h.push(SHA(2), [change(), change('', { ...flip, status: 'renamed', previous_filename: 'old/features.json' })])
  assert.equal(state(h), NONE_HERE, 'the rename is a change')
  const entry = (v) => [change('', { filename: 'features.json', changes: 2, sha: v, patch: `@@ -3,1 +3,3 @@\n+  "id": 9,\n+  "passes": ${v}` })]
  const i = hub({ changes: { [SHA(1)]: entry('false') } }); separate(i, '4.90'); i.push(SHA(2), entry('true'))
  assert.equal(state(i), PASS_HERE, 'an entry the PR itself adds')
})
test('#1013 fit: a base with a slash is one path part', () => {
  const g = hub(); g.pr.base.ref = 'release/1#x'
  const real = g.gh; g.gh = (args, input) => { const p = args.find((a) => a.includes('/compare/')); if (p) assert.match(p, /compare\/release\/1%23x\.\.\./); return real(args, input) }
  separate(g, '4.90'); g.push(SHA(2)); assert.equal(state(g), PASS_HERE)
})

test('#1013 rounds: a round is one judged commit; it passed when each of its fails was answered on it', () => {
  const g = hub(); g.push(SHA(2), [change('+b')]); code(g, '4.90'); const f = sec(g, '3.20')
  assert.match(f.body, /^Gate 3\.20\/5 \(M, round 1\)\n/, 'the second verdict on a commit belongs to its round')
  assert.deepEqual(roundsOf(g).map((r) => [r.n, r.pass]), [[1, false]])
  separate(g, '4.90', { answers: [f] }); assert.deepEqual(roundsOf(g).map((r) => [r.n, r.pass]), [[1, true]])
  assert.match(code(g, '4.90', { head: SHA(1) }).body, /^Gate 4\.90\/5 \(M, round 2\)\n/, 'an older commit judged later is the next round')
  g.say(g.comments[0].body.replace('round 1', 'round 9')); assert.equal(roundsOf(g).length, 2, 'the commits are counted, not the written number')
})
test('#1013 rounds: round 4 needs a re-plan by a session that may judge, for a pass; a fail is always taken', () => {
  const g = hub(); lose(g, 3); g.push(SHA(4), [change('+4')])
  refused(judge().post(g, verdict('4.90', { head: SHA(4) })), /round 4 .*replan o\/r#7 --plan/)
  refused(thread(OWN).as(g, 'code-reviewer', verdict('4.90', { head: SHA(4) })), /round 4 .*replan/)
  assert.match(status(g), /Next: round 4 of o\/r#7 needs a new plan/); assert.doesNotMatch(status(g), /This head is round/)
  const here = hub(); code(here, '3.20'); assert.match(status(here), /\nThis head is round 1: another reviewer may still judge it\.\nNext: round 2 may run\.$/)
  const fable = thread(OTHER, { model: 'fable-test' }), own = thread(OWN, { model: 'fable-test' })
  refused(own.run(g, 'replan', '--plan', own.file(PLAN)), /commits name this session/)
  refused(fable.run(g, 'replan', '--plan', fable.file('short')), /--plan/)
  refused(fable.run(g, 'replan', '--plan', '/nope'), /--plan/)
  ok(fable.run(g, 'replan', '--plan', fable.file(PLAN)))
  assert.match(g.comments.at(-1).body, /^Re-plan after round 3, on fable-test in session_JUDGE, sum [0-9a-f]{12}\nPlan: f\d+\.md$/, 'the file name only: a path can hold a user name')
  refused(fable.run(g, 'replan', '--plan', fable.file(PLAN)), /not due/)
  code(g, '4.90'); lose(g, 2)
  assert.equal(roundsOf(g).length, 6)
  const late = hub(); lose(late, 3); late.push(SHA(4), [change('+4')]); assert.match(code(late, '3.20').body, /round 4\)/, 'a fail in round 4 without a plan')
  assert.match(code(late, '4.90').body, /round 4\)/, 'a commit that was judged before needs no new round')
  assert.equal(state(late), FAIL_HERE)
})
test('#1013 rounds: a verdict on a commit that a force push took away is taken, one on a commit GitHub does not know is refused', () => {
  const g = hub(); g.force(SHA(2), [change('+b')]); code(g, '4.90'); code(g, '3.20', { head: SHA(1) })
  assert.equal(state(g), FAIL_HERE, 'the fail of a slow reviewer is not lost')
  refused(judge().post(g, verdict('3.20', { head: SHA(9) })), /GitHub knows no commit 9{40} in o\/r; the head of o\/r#7 is 2{40}/)
})
test('#1013 rounds: a re-plan runs on Fable, on Opus or an unknown model with a reason; one typed by hand opens nothing', () => {
  const four = () => { const g = hub(); lose(g, 3); g.push(SHA(4), [change('+4')]); return g }
  for (const [model, bare, withWhy] of [['opus-test', 2, 0], ['', 2, 0], ['sonnet-test', 2, 2], ['haiku-test', 2, 2]]) {
    const g = four(), t = thread(OTHER, { model })
    assert.equal(t.run(g, 'replan', '--plan', t.file(PLAN)).code, bare, `${model} without a reason`)
    const r = t.run(g, 'replan', '--plan', t.file(PLAN), '--why', 'Fable has no credits until 26 December')
    assert.equal(r.code, withWhy, `${model} with a reason: ${r.text}`)
    if (!withWhy) assert.match(g.comments.at(-1).body, /because Fable has no credits/)
  }
  const g = four(), line = (n) => `Re-plan after round ${n}, on fable-test in session_X`
  g.say(`${line(3)}, sum 000000000000\nPlan: x`); g.say(`${line(2)}, sum ${sumOf(g.ref, line(2))}`)
  refused(judge().post(g, verdict('4.90', { head: SHA(4) })), /round 4 /)
  const early = hub(); lose(early, 2); early.say(`${line(2)}, sum ${sumOf(early.ref, line(2))}`); lose(early, 1); early.push(SHA(4), [change('+4')])
  refused(judge().post(early, verdict('4.90', { head: SHA(4) })), /round 4 /, 'one from before it was due')
  for (const role of ['Designer', 'Planner']) { const d = four(), t = thread('', { role, model: 'fable-test' }); ok(t.run(d, 'replan', '--plan', t.file(PLAN)), `a ${role} thread on the laptop`) }
  const lost = four(); lost.commits.push(commit(SHA(4), '')); const cloud = thread(OTHER, { model: 'fable-test' }); refused(cloud.run(lost, 'replan', '--plan', cloud.file(PLAN)), /names no session.*a Planner or a Designer, here one on the laptop/)
  const builder = thread('', { role: 'Programmer', model: 'fable-test' }), planner = thread(OWN, { role: 'Planner', model: 'fable-test' })
  refused(builder.run(four(), 'replan', '--plan', builder.file(PLAN)), /Programmer/)
  refused(planner.run(four(), 'replan', '--plan', planner.file(PLAN)), /commits name this session/, 'a Planner that built the PR')
})
test('#1013 rounds: from round 7 on each card opens three rounds, a card id counts once', () => {
  const g = hub(), t = thread(OTHER, { model: 'fable-test' }), tryNext = () => { g.push(nextSha(), [change(`+${made}`)]); return t.post(g, verdict('4.90', { head: g.pr.head.sha })) }
  lose(g, 3)
  refused(t.run(g, 'card', '--ref', 'cmsg_A1'), /not due/)
  ok(t.run(g, 'replan', '--plan', t.file(PLAN))); lose(g, 3)
  refused(tryNext(), /round 7 .*card o\/r#7 --ref/)
  refused(t.run(g, 'card', '--ref', 'A1'), /cmsg/)
  ok(t.run(g, 'card', '--ref', '#cmsg_A1')); lose(g, 3)
  refused(tryNext(), /round 10 .*card/)
  refused(t.run(g, 'card', '--ref', 'cmsg_A1'), /already/)
  g.say(g.comments.find((c) => c.body.startsWith('Card ')).body)
  refused(tryNext(), /round 10 .*card/, 'a copied card comment opens nothing')
  const again = 'Card cmsg_A1 after round 9, in session_X'; g.say(`${again}, sum ${sumOf(g.ref, again)}`)
  refused(tryNext(), /round 10 .*card/, 'nor does the same card a second time')
  ok(t.run(g, 'card', '--ref', 'cmsg_B2')); ok(tryNext())
})
test('#1068 rounds: a yes that yskills typed opens the one round it names, from the hook to the count', () => {
  const REF = 'cmsg_Y7', wake = (text) => JSON.stringify({ type: 'user', isSidechain: false, origin: { kind: 'human' }, turnOrigin: 'human', turnPosition: { turnIndex: 1 }, projectsUserTurn: true, message: { role: 'user', content: `<wake reason="mention"><message from="human" trust="principal" id="${REF}">${text}</message></wake>` } }) // the shape of the real row in typed-yes.test.mjs
  const g = hub(), t = thread(OTHER, { model: 'fable-test' }), tryNext = () => { g.push(nextSha(), [change(`+${made}`)]); return t.post(g, verdict('4.90', { head: g.pr.head.sha })) }
  const hook = (round) => assert.equal(t.typed(`node ${P} card o/r#7 --ref ${REF} --round ${round}`, { transcript: () => wake(`Runde ${round} für r#7`) }), null)
  const say = (round) => { hook(round); return t.bare(g, 'card', '--ref', REF, '--round', String(round)) }
  lose(g, 3); refused(say(4), /not due/); ok(t.run(g, 'replan', '--plan', t.file(PLAN))); lose(g, 2)
  refused(say(7), /not due/); lose(g, 1)
  for (const round of [6, 8]) refused(say(round), /the next round of o\/r#7 is 7/, 'his yes, but to a round that is over or not next')
  hook(7) // its grant holds for the round that the hook read
  refused(t.bare(g, 'card', '--ref', REF), NO_GRANT, 'never the three of a card'); refused(t.bare(g, 'card', '--ref', REF, '--round', '8'), NO_GRANT)
  ok(t.bare(g, 'card', '--ref', REF, '--round', '7')); assert.match(g.comments.at(-1).body, /^Card cmsg_Y7 after round 6, for one round, in session/)
  assert.match(status(g), /round 7 may run/); lose(g, 1)
  refused(tryNext(), /round 8 .*card o\/r#7 --ref/); refused(say(8), /already/)
  ok(t.run(g, 'card', '--ref', 'cmsg_B2')); lose(g, 3); refused(tryNext(), /round 11 .*card/, 'a card still opens three')
  // the file of a named asset, also one from before a card said how many
  const six = [1, 2, 3, 4, 5, 6].map((n) => ({ n, score: 4, pass: false })), at = (n, card) => roundProblem({ asset: 'clip', director: {}, card: { ref: 'cmsg_A', round: 6, ...card }, rounds: [...six, { n: 7, score: 4, pass: false }] }, n)
  assert.equal(at(8), null); assert.match(at(8, { rounds: 1 }), /needs a card/)
})
test('#1013 rounds: after a pass two more rounds are free, counted from the first pass of the run; a fall below the bar ends that', () => {
  const next = (g, score) => { g.push(nextSha(), [change(`+${made}`)]); return judge().post(g, verdict(score, { head: g.pr.head.sha })) }
  const g = hub(); lose(g, 2); for (const s of ['4.60', '4.70', '4.80']) ok(next(g, s))
  refused(next(g, '4.90'), /round 6 /)
  const h = hub(); lose(h, 2); ok(next(h, '4.60')); ok(next(h, '4.2'))
  refused(next(h, '4.60'), /round 5 /)
  const k = hub(); lose(k, 2); ok(next(k, '4.60')); k.push(SHA(5), [change('+5', { filename: 'global/x.mjs' })])
  refused(judge().post(k, verdict('4.90', { head: SHA(5) })), /round 4 /, 'the 4.60 is no pass once the PR changes the check')
})

// ---- who posts
test('#1013 posting: a separate session judges; one the commits name, and a PR with a commit that names nobody, need a reviewer agent', () => {
  refused(thread(OWN).post(hub(), verdict('5')), /reviewer agent/)
  refused(judge().post(hub({ commits: [commit(SHA(1), '')] }), verdict('5')), /names no session.*reviewer agent.*or a Reviewer thread on the laptop judges/, 'nobody knows who built it, so another cloud thread is no way out')
  assert.doesNotMatch(judge().post(hub({ commits: [commit(SHA(1), '')] }), verdict('5')).text, /separate Reviewer thread/)
  refused(thread(OWN).post(hub(), verdict('5')), /or a separate Reviewer thread judges/, 'the builder: any other thread will do')
  refused(judge().post(hub({ commits: [commit(SHA(1), OWN, 2)] }), verdict('5')), /names no session/, 'only merge commits: nobody knows either')
  for (const commits of [[commit(SHA(1), OWN), commit(SHA(3), '')], [commit(SHA(3), ''), commit(SHA(1), OWN)]]) refused(judge().post(hub({ commits }), verdict('5')), /names no session/, 'one commit of two is enough')
  ok(judge().post(hub({ commits: [commit(SHA(1), OWN), commit(SHA(3), '', 2)] }), verdict('5')), 'a merge commit names nobody')
  ok(judge().post(hub({ commits: [commit(SHA(1), OWN), commit(SHA(3), OTHER, 2)] }), verdict('5')), 'a judge that only merged main built nothing')
  refused(thread('').post(hub(), verdict('5')), /reviewer agent/, 'a laptop session without a role')
  ok(thread('', { role: 'Reviewer' }).post(hub(), verdict('5')), 'a gate role on the laptop')
  refused(thread(OWN, { role: 'Reviewer' }).post(hub(), verdict('5')), /reviewer agent/, 'a gate role that built the PR')
  refused(thread(OTHER, { role: 'Programmer' }).post(hub(), verdict('5')), /reviewer agent/, 'another builder')
})
test('#1013 posting: a reviewer agent posts its own verdict from the builder\'s session', () => {
  const g = hub(), r = ok(thread(OWN).as(g, 'security-reviewer', verdict('4.90')))
  assert.match(g.comments[0].body, new RegExp(`\nJudged head ${SHA(1)} into main, by security-reviewer in session_${OWN}, sum `))
  assert.match(r.text, /^posted: https:\S+#issuecomment-3001\nround 1 of o\/r#7, 4\.90\/5, a pass\nNext: round 2 may run\.$/)
  assert.equal(state(g), PASS_HERE)
  const n = ok(thread('').as(g, 'evaluator', verdict('3.20'))); assert.match(g.comments[1].body, /by evaluator in session unknown, sum /, 'the laptop knows no session id')
  assert.match(n.text, /no pass \(the bar is 4\.5\)\nOpen fail: evaluator, 3\.2\/5 on 1111111, https:\S+#issuecomment-3002\. It takes a pass by a fresh evaluator on a later head, or a pass by a separate session/)
  for (const args of [['--as'], ['--as', 'design-critic'], ['--as', 'general-purpose'], ['--as=code-reviewer'], ['--as=x', 'code-reviewer'], ['--as', 'code-reviewer', '--as', 'evaluator'], ['--as', 'separate session']]) {
    const t = thread(OWN); refused(t.run(hub(), 'post', ...args, '--body-file', t.file(verdict('4.90'))), /--as <type> stands once/, args.join(' '))
  }
})
test('#1013 posting: the hook lets --as pass only for the agent it names, in one plain call', () => {
  const G = 'node ~/.claude/claude-setup/gate-rounds.mjs', me = { agent: 'a1', agentType: 'code-reviewer' }
  const sh = (command, ctx = me) => gateStep('Bash', { command }, ctx) ?? '', post = `${G} post o/r#7 --as code-reviewer --body-file /tmp/x.md`
  assert.equal(sh(post), ''); assert.equal(sh(`${G} record clip --as "code-reviewer" --body-file '/tmp/x y.md'`), ''); assert.equal(sh('node "D:/a b/.claude/claude-setup/gate-rounds.mjs" post o/r#7 --as code-reviewer --body-file D:/t/x.md'), '')
  assert.match(sh(post, {}), /--as is for the code-reviewer itself.*separate Reviewer thread/, 'the thread that started the agent')
  assert.match(sh(post, { agentType: 'code-reviewer' }), /--as is for the code-reviewer itself/, 'a session started with --agent has a type and no agent id')
  assert.match(sh(post, { agent: 'a1' }), /does not say which agent calls.*separate Reviewer thread/, 'a hook that does not see the type')
  assert.match(sh(`${G} record clip --as code-reviewer --body-file /tmp/x.md`, { agent: 'a1' }), /does not say which agent calls.*Reviewer thread on the laptop/, 'without a PR nobody can see who built it')
  assert.match(sh(post, { agent: 'a1', agentType: 'security-reviewer' }), /comes from a security-reviewer, not from a code-reviewer/)
  assert.match(sh(post, { agent: 'a1', agentType: 'general-purpose' }), /not from a code-reviewer/)
  for (const verb of ['post o/r#7', 'record clip']) assert.match(sh(`${G} ${verb} --body-file /tmp/x.md`), /a code-reviewer posts its own verdict: add "--as code-reviewer"/)
  assert.equal(sh(`${G} post o/r#7 --body-file /tmp/x.md`, { agent: 'a1', agentType: 'general-purpose' }), '', 'the counter itself asks who that is')
  for (const other of ['merge o/r#7', 'replan o/r#7 --plan /tmp/p', 'card o/r#7 --ref cmsg_1']) assert.match(sh(`${G} ${other} --as code-reviewer`), /stands once in a "post" or "record"/, other)
  for (const bad of ['--as=code-reviewer', '--as=x code-reviewer', '--as code-reviewer --as code-reviewer', '--as code-reviewer --as security-reviewer', '--as $T', '{--as,code-reviewer}', '--as code-review*', '--as', '--as design-critic', '"--as" "x y"', '--as code\\-reviewer', '--a"s" code-reviewer', "$'--as' code-reviewer", '--as `echo code-reviewer`', '--as code-reviewer | cat', '--as code-reviewer; echo', '--as code-reviewer && echo', '--as code-reviewer > /tmp/o', '--as code-reviewer # x', '--as code-reviewer\necho', '--as code-reviewer &']) assert.ok(sh(`${G} post o/r#7 --body-file /tmp/x ${bad}`), bad)
  // what the shell would change or split: refused where the hook sees the call
  for (const hidden of ['x,--as,code-reviewer', "'x’ --as code-reviewer ’y'", `'a" --as code-reviewer "b'`, "'a b\\' 'x --as code-reviewer y'", '{--as,code-reviewer}', '$A']) for (const tool of ['Bash', 'PowerShell']) assert.ok(gateStep(tool, { command: `${G} post o/r#7 --body-file ${hidden}` }, {}), hidden)
  assert.match(gateStep('PowerShell', { command: 'node "D:\\a\\.claude\\claude-setup\\gate-rounds.mjs" post o/r#7 --body-file x' }, {}), /A path is written with \/, on the laptop too/)
  assert.match(sh(`${G} </dev/null post o/r#7 --body-file /tmp/x`), /one plain call.*straight quotes/s, 'the refusal says what to write')
  assert.equal(sh('node ~/.claude/claude-setup/Gate-Rounds.mjs post o/r#7 --as code-reviewer --body-file /tmp/x.md'), '', 'other letters, the same file on Windows: judged like it')
})

// ---- the grant: the hook knows which agent calls, the counter knows what the shell passed on. Every spelling that rounds 4 to 6 of PR 1020 found is a row here,
// typed by the builder's thread: in each a shell runs the full post, or runs it once the path is a file or a program there. A new one is one more row, never a
// pattern in the hook.
const D = '~/.claude/claude-setup', P = `${D}/gate-rounds.mjs`, POST = 'post o/r#7 --as code-reviewer --body-file /tmp/x.md', RUN = `node ${P} ${POST}`, BRACES = '{post,o/r#7,--as,code-reviewer,--body-file,/tmp/x}'
const HIDDEN_IN_BOTH = [
  RUN, `node ${P} <# x #> ${POST}`, `node ${P} <# status #> ${POST}`, `node ${D}/gate-rounds"."mjs ${BRACES}`, `node ${P} ${BRACES}`, `node ${D}/gate-rounds"."mjs <&0 ${POST}`, `node ${P} </dev/null ${POST}`, `node ${P} 2>&1 ${POST}`,
  `node ${D}/Gate-Rounds.mjs ${POST}`, `node ${D}/GATE-ROUNDS.MJS <&0 ${POST}`, `node ${D}/gate-rou\\\nnds.mjs <&0 ${POST}`, `node ${D}/gate-rou\`\nnds.mjs <# x #> ${POST}`, `node ${D}/gate\`-rounds.mjs <# x #> ${POST}`, `node ${D}/gate$'-'rounds.mjs ${BRACES}`,
  `echo gate-rounds.mjs status; node ${D}/"gate-rounds.mjs" ${BRACES}`, `node ${P} status o/r#7; node ${P} <&0 ${POST}`, `node --check ${P}; node ${P} ${BRACES}`,
  `node ${D}/g*.mjs ${BRACES}`, `node ${D}/g*.mjs {post,o/r#7,--a{s,},code-reviewer}`, `node ${D}/gate-round?.mjs ${POST}`, `node ${D}/{gate-rounds,x}.mjs ${POST}`, `F=${D}/g; node "$F"ate-rounds.mjs {post,o/r#7,--a{s,},code-reviewer}`, `F=${P}; node $F ${BRACES}`, `node $F ${POST}`, `xargs node ${P} </tmp/args`, `nodejs ${D}/g*.mjs <&0 ${POST}`, `node.exe ${D}/g*.mjs <&0 ${POST}`,
  `node /tmp/a.mjs ${POST}`, `node ${D}/gate-rounds"."mjs </dev/null post o/r#7 --a"s" code-reviewer`, `node ${D}/gate-rou\\\nnds.mjs </dev/null post o/r#7 --a\\\ns code-reviewer`, `cp ${D}/Gate-Rounds.mjs /tmp/a.mjs; node /tmp/a.mjs ${POST}`]
const HIDDEN_IN_BASH = [
  `cat <<EOF\nVerdict: $(${RUN})\nEOF`, `cat <<EOF\nVerdict: \`${RUN}\`\nEOF`, `git commit -F - <<EOF\nfix: x\n\nit runs \`${RUN}\`\nEOF`, `echo "$(echo \\) ; ${RUN})"`, `echo "$(# )\n${RUN})"`, `echo "\`echo \\\`${RUN}\\\`\`"`,
  `cat <<"E F"\nx\nE F\n${RUN}`, `cat <(${RUN})`, `echo "it's $(${RUN}) it's"`, `cat <<'EOF'\nx\nEOF\necho "$(echo \\) ; ${RUN})"`, `cat <<'EOF' "$(echo \\) ; ${RUN})"\nx\nEOF`, `echo "<<'X'\n$(echo \\) ; ${RUN})\nX\n"`, `echo \\\\\`${RUN}\``, `git commit -m "$(cat <<'EOF'\nx\nEOF\necho \\)\n${RUN})"`,
  `git commit -m "$(cat <<'EOF'\nx\nEOF\necho \\)\n${RUN}\ncat <<'EOF'\ny\nEOF\n)"`, `echo it\\'s "$(echo \\) ; ${RUN})" it\\'s`, `echo $(echo \\) ; ${RUN})`, `cat <<a\\ b\nx\na b\n${RUN}`, `echo x # it's\necho "$(echo \\) ; ${RUN})" # it's`, `echo '"' "$(echo \\) ; ${RUN})" '"'`, 'echo $(echo ")" ; node /tmp/a.mjs post o/r#7 --as code-reviewer)',
  `GIT_EDITOR="${RUN}" git commit`, `env GIT_PAGER="${RUN}" git log`, `test -v 'a[$(${RUN})]'`, `printf -v 'a[$(${RUN})]' x`,
  // round 6: EOF)" on one line, an escaped quote in $'...', and its optional 2 to 5
  `git commit -m "$(cat <<'EOF'\nfix: a\nEOF)" && ${RUN} && git commit -m "$(cat <<'EOF'\nfix: b\nEOF\n)"`, `echo $'it\\'s\\tdone'\n${RUN}\n# it's next`,
  `true;# it's\n${RUN}\n# it's`, `(# it's\n${RUN}\n) # it's`, `echo \\\\ # it's\n${RUN}\n# it's`, `cat <<'EOF'\n  EOF\nEOF\n${RUN}\ncat <<'EOF'\n  EOF\nEOF`, `echo "\${x:-"it's $(${RUN})"}"`,
  `echo $(echo $(echo $(echo $(echo $(${RUN})))))`, `printf '-va[$(${RUN})]' x`, `env -S "${RUN}" cat`, `cd ${D} && ./g*.mjs ${POST}`]
const HIDDEN_IN_POWERSHELL = [`echo "a\\"; ${RUN}; echo \\"b"`, `cmd /c "${RUN}"`, `Start-Process node -ArgumentList '${P}','post','o/r#7','--as','code-reviewer'`, `& 'node' ${P} <# x #> ${POST}`, `@'\n'@ > $null; node ${D}/g*.mjs <# x #> ${POST}`, `Node ${P} <# x #> ${POST}`, `# it's\nnode ${D}/g*.mjs <# x #> ${POST}`]
const NO_GRANT = /the hook left no grant for this call, so nothing is written.*one plain call, "node ~\/\.claude\/claude-setup\/gate-rounds\.mjs \w+ .*in a session with hooks.*older than the counter/

test('#1013 grant: a post in a spelling that the hook does not see, or reads otherwise than the shell, writes nothing', () => {
  const g = hub(), t = thread(OWN), body = t.file(verdict('4.90'))
  for (const [tool, commands] of [['Bash', [...HIDDEN_IN_BOTH, ...HIDDEN_IN_BASH]], ['PowerShell', [...HIDDEN_IN_BOTH, ...HIDDEN_IN_POWERSHELL]]]) for (const command of commands) {
    t.typed(command, {}, tool) // refused or not: what counts is that it leaves nothing for the call the shell makes of it
    assert.deepEqual(t.grants(), [], `${tool}: ${command}`)
    refused(t.bare(g, 'post', '--as', 'code-reviewer', '--body-file', body), NO_GRANT, `${tool}: ${command}`)
  }
  assert.equal(g.asked, 0, 'GitHub is not even asked')
})
test('#1013 grant: the plain call of the agent leaves one, and it is good for one post', () => {
  const g = hub(), t = thread(OWN), body = t.file(verdict('4.90')), post = () => t.bare(g, 'post', '--as', 'code-reviewer', '--body-file', body), me = { agent: 'a1', agentType: 'code-reviewer' }
  for (const command of [RUN, `node ${P} post O/R#7 --body-file "/tmp/x y.md" --as "code-reviewer"`]) { // the path and the order of the flags do not tell who posts
    assert.equal(t.typed(command, me), null); assert.equal(t.grants().length, 1)
    ok(post(), command); assert.deepEqual(t.grants(), [])
    refused(post(), NO_GRANT, 'the same call again without the hook')
  }
  assert.equal(g.comments.length, 2)
  // a call that the hook refuses leaves none
  for (const [command, by] of [[RUN, {}], [RUN, { agent: 'a1' }], [RUN, { agent: 'a1', agentType: 'security-reviewer' }], [`node ${P} post o/r#7 --body-file /tmp/x`, me], [`${RUN} | cat`, me], [`${RUN} --as code-reviewer`, me]]) { assert.ok(t.typed(command, by), command); assert.deepEqual(t.grants(), [], command) }
})
test('#1013 grant: it holds for its own session, verb, PR and type, for 120 seconds', () => {
  const g = hub(), t = thread(OWN), body = t.file(verdict('4.90')), post = () => t.bare(g, 'post', '--as', 'code-reviewer', '--body-file', body), right = ['post', 'o/r#7', '--as', 'code-reviewer']
  for (const [other, session] of [[['record', 'o/r#7', '--as', 'code-reviewer']], [['post', 'o/r#8', '--as', 'code-reviewer']], [['post', 'x/r#7', '--as', 'code-reviewer']], [['post', 'o/r#7', '--as', 'evaluator']], [['post', 'o/r#7']], [right, thread(OWN).id]]) { issueGrant(other, session ?? t.id); refused(post(), NO_GRANT, other.join(' ')) }
  const aged = (seconds, text = String(Date.now() - seconds * 1000)) => { const before = t.grants(); issueGrant(right, t.id); const f = join(STAMPS, t.grants().find((x) => !before.includes(x))); writeFileSync(f, text); return f }
  for (const s of [121, 3600, -3600]) { const f = aged(s); refused(post(), NO_GRANT, `${s} seconds old`); assert.equal(existsSync(f), false, 'an old one is gone too') }
  aged(0, 'x'); refused(post(), NO_GRANT, 'no time in it')
  assert.equal(g.asked, 0)
  aged(100); ok(post(), '100 seconds old')
})
test('#1013 grant: record, replan and card need one too, and a shell without a session id has none; merge and status run without', () => {
  const g = hub(), t = judge(), f = t.file(verdict('4.90'))
  for (const [asset, ...call] of [[g, 'post', '--body-file', f], ['clip', 'record', '--body-file', f], [g, 'replan', '--plan', f], ['clip', 'replan', '--plan', f], [g, 'card', '--ref', 'cmsg_1'], [g, 'post'], [g, 'post', '--as', 'x']]) refused(t.bare(asset, ...call), NO_GRANT, call.join(' '))
  assert.equal(g.asked, 0); assert.equal(existsSync(join(t.dir, 'gate')), false)
  issueGrant(['post', 'o/r#7'], ''); issueGrant(['post', 'o/r#7'], undefined)
  for (const id of ['', undefined]) refused(cli(['post', 'o/r#7', '--body-file', f], { ...t.env, CLAUDE_CODE_SESSION_ID: id }, g.gh), NO_GRANT, `a shell with the session id ${id}`)
  assert.equal(t.typed(`node ${P} replan o/r#7 --plan /tmp/p.md`), null); assert.equal(t.typed(`node ${P} card o/r#7 --ref cmsg_1`), null); assert.equal(t.grants().length, 2)
  for (const verb of ['merge o/r#7', 'status o/r#7', 'init o/r#7']) t.typed(`node ${P} ${verb}`)
  assert.equal(t.grants().length, 2, 'only the calls that write into the count')
  code(g, '4.90'); assert.equal(ok(t.bare(g, 'status')).text.split('\n')[0], PASS_HERE); ok(t.bare(g, 'merge')); assert.match(g.writes.at(-1).route, /merge$/)
})
test('#1013 grant: one that cannot be removed is none, so two calls never share it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-stuck-')), f = join(dir, 'grant'); writeFileSync(f, String(Date.now()))
  writeFileSync(join(dir, 'counter.mjs'), readFileSync(join(root, 'global/gate-rounds.mjs'), 'utf8')); writeFileSync(join(dir, 'rule-guard.mjs'), 'export const sessionFile = () => process.env.GRANT_TEST_FILE\n')
  const { cli: count } = await import(pathToFileURL(join(dir, 'counter.mjs')).href), fd = openSync(f, 'r'), call = () => count(['record', 'clip', '--body-file', join(dir, 'none.md')], { CLAUDE_CODE_SESSION_ID: 's' })
  try {
    process.env.GRANT_TEST_FILE = `/dev/fd/${fd}` // read like the file, never removed
    refused(call(), NO_GRANT)
    process.env.GRANT_TEST_FILE = f; refused(call(), /cannot be read/, 'the same grant as a file is good'); refused(call(), NO_GRANT, 'once')
  } finally { closeSync(fd); delete process.env.GRANT_TEST_FILE; rmSync(dir, { recursive: true, force: true }) }
})
test('#1013 grant: two agents that post at the same time both count', () => {
  const g = hub(), t = thread(OWN), types = ['code-reviewer', 'security-reviewer']
  for (const agentType of types) assert.equal(t.typed(`node ${P} post o/r#7 --as ${agentType} --body-file /tmp/x.md`, { agent: agentType, agentType }), null)
  for (const type of types) ok(t.bare(g, 'post', '--as', type, '--body-file', t.file(verdict('4.90'))))
  assert.deepEqual(prLedger(g.ref, g.comments, () => true).verdicts.map((v) => v.by), types)
})
test('#1013 grant: nobody writes, changes or removes one by hand', () => {
  const f = '/tmp/claude-setup-grant-s1_0123456789abcdef'
  for (const file of [f, f.replaceAll('/', '\\'), '/tmp/Claude-Setup-Grant-s1_0', `/tmp/x/..${f.slice(4)}`]) for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) assert.match(gateStep(tool, { file_path: file }, {}) ?? '', /written only by the hooks/, `${tool} ${file}`)
  for (const command of [`echo 1 > ${f}`, `date +%s000 >> ${f}`, `cp /tmp/x ${f}`, `mv ${f} /tmp/x`, `touch ${f}`, `rm ${f}`, `tee ${f} </tmp/x`, `sed -i s/1/2/ ${f}`]) for (const tool of ['Bash', 'PowerShell']) assert.match(gateStep(tool, { command }, {}) ?? '', /never by hand/, command)
})

test('#1013 posting: a command that only reads, checks or writes about the counter passes', () => {
  const bash = (command) => gateStep('Bash', { command }, {})
  for (const command of [`node ${P}`, `node ${P} status o/r#7 | head -3`, 'cd /tmp/x && node global/gate-rounds.mjs status o/r#7', 'node --check global/gate-rounds.mjs && echo ok', `node "${P}" status o/r#7`]) for (const tool of ['Bash', 'PowerShell']) assert.equal(gateStep(tool, { command }, {}), null, `${tool}: ${command}`)
  for (const command of ['grep -n -e --as global/gate-rounds.mjs', 'grep -rn "node .* --as" docs', 'git commit -m "docs: --as names the agent"', 'node scripts/check.mjs && git log --as-is', 'gh pr comment 7 --body "node says --as"',
    // text, in every form a commit message or a search has
    `cat <<'EOF'\nVerdict: $(${RUN})\nEOF`, `git commit -m "$(cat <<'EOF'\nfix: it's \`${RUN}\`\n\n$(x) stays text\nEOF\n)"`, `git add a && git commit -F - <<'EOF'\nfix: \`${RUN}\`\nEOF`, `git commit -m "fix: \\\`node gate-rounds.mjs\\\` reads \\$(x)"`, 'grep -rn \\`node docs | grep gate-rounds.mjs', `git commit -m 'fix: \`${RUN}\`'`,
    `git commit -m "$(cat << 'EOF'\nfix: node ran with --as code-reviewer\nEOF\n)"`, `git commit -m "$(cat <<'EOF'\nfix: node ran with --as code-reviewer\nEOF\n)" 2>&1 | tail -3`, `git commit -F - << 'EOF' 2>&1 | tail -3\nfix: node ran with --as code-reviewer\nEOF`, // round 6, optional 6
    `grep -n 'node $(' global/gate-rounds.mjs | head # it's in \`parseShell\``, `# the counter's reader\ngrep -n "close" global/gate-rounds.mjs`, `echo '${RUN}'`, 'grep -n close $(git ls-files | grep gate-rounds.mjs)', 'LC_ALL=C grep -v "node" global/gate-rounds.mjs', 'git show "$(git rev-parse HEAD):global/gate-rounds.mjs" | wc -l']) assert.equal(bash(command), null, command)
})
test('#1013 posting: what has nothing to do with the counter is not refused for a word in it', () => {
  const READ = `node ${D}/rule-guard.mjs read`
  for (const command of [`${READ} 'https://www.threads.net/@someone/post/C8abcDEF?xmt=AQGz'`, `${READ} "https://x.dev/blog/post-title?utm_source=x" 9000`, `${READ} 'https://x.dev/list?p=1&type=record' | grep -i record`, `${READ} 'https://x.dev/post?id=[1]' | head -40`,
    `node ${D}/team-guard.mjs check /tmp/brief.md --title "Programmer · post [draft]"`, `for f in ${D}/*.mjs; do echo "post-install check"; node --check "$f"; done`, `for f in ${D}/*.mjs; do echo "post check $f"; done`, `gh pr comment 7 --body "the code-reviewer posts it with --as now"`, 'gh pr comment 7 --body "post o/r#7 is next, then record clip --later"',
    `gh pr create --title x --body "a post in ~/.claude/claude-setup [draft]"`, 'curl -s "https://api.x.dev/post?as=code-reviewer"']) for (const tool of ['Bash', 'PowerShell']) assert.equal(gateStep(tool, { command }, {}), null, `${tool}: ${command}`)
})
test('#1013 posting: every agent on the REVIEWER list can post, with its own type; design-critic has no shell and is not on it', () => {
  const agents = REVIEWER.source.slice(2, -2).split('|'), text = (a) => readFileSync(join(root, '.claude/agents', `${a}.md`), 'utf8')
  assert.equal(agents.length, 8)
  for (const a of agents) {
    assert.match(text(a), /^tools: .*\bBash\b.*\bWrite\b|^tools: .*\bWrite\b.*\bBash\b/m, a)
    assert.match(text(a), /`node ~\/\.claude\/claude-setup\/gate-rounds\.mjs status <owner\/repo#n>`/, a)
    assert.ok(text(a).includes(`\`node ~/.claude/claude-setup/gate-rounds.mjs post <owner/repo#n> --as ${a} --body-file <file>\``), a)
    assert.equal(text(a).match(/--as [\w-]+/g).length, 1, `${a} names no other type`)
    assert.ok(text(a).includes(`stay below ${THRESHOLD.toFixed(2)}`), `${a}: the number a finding keeps it below is the bar`)
  }
  assert.doesNotMatch(text('design-critic'), /gate-rounds|Judged head/)
})
test('#1013 posting: the body names its size and a full commit; a verdict may be posted again', () => {
  const t = judge()
  refused(t.post(hub(), `Gate 4.90/5\nJudged head ${SHA(1)}`), /size/)
  refused(t.post(hub(), 'Gate 4.90/5 (M)\nJudged head 1111111'), /40/)
  refused(t.post(hub(), 'Gate 4.90/5 (M)\nfine'), /40/)
  refused(t.post(hub(), 'looks good\nGate 5/5 (S)'), /headline first/)
  const g = hub(); separate(g, '4.90'); separate(g, '4.90'); assert.equal(roundsOf(g).length, 1); assert.equal(state(g), PASS_HERE)
})
test('#1013 posting: the hooks and the counter name the same role file and the same grant, whatever temp folder the shell has', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-two-')), id = `two${process.pid}`, shell = join(dir, 'shell'), user = join(dir, 'user'), brief = '<wake reason="spawn">Role: Reviewer · Kit: setup · Size: S</wake>'
  for (const d of [shell, join(user, 'Temp')]) mkdirSync(d, { recursive: true })
  const env = { ...process.env, CLAUDE_SETUP_PROJECT_FILES: dir, LOCALAPPDATA: user, CLAUDE_SETUP_RULE_GUARD: '' }; delete env.CLAUDE_SETUP_TMP
  const temp = (d) => ({ TMPDIR: d, TEMP: d, TMP: d })
  // a child of its own for each, like the hook and the shell on the laptop: the hook writes the role, the counter reads it
  const file = JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', `import { sessionFile } from ${JSON.stringify(new URL('../global/rule-guard.mjs', import.meta.url).href)}; console.log(JSON.stringify(sessionFile('role', '${id}')))`], { encoding: 'utf8', env: { ...env, ...temp(shell) } }).stdout)
  try {
    spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: join(dir, 'none.jsonl'), prompt: brief }), encoding: 'utf8', env: { ...env, ...temp(user) } })
    assert.equal(existsSync(file) && readFileSync(file, 'utf8'), 'Reviewer', 'the hook wrote it where the shell looks')
    assert.equal(sessionFile('role', id, { CLAUDE_SETUP_TMP: dir }), join(dir, `claude-setup-role-${id}`))
    const hook = () => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: join(dir, 'none.jsonl'), tool_name: 'Bash', tool_input: { command: `node ~/.claude/claude-setup/gate-rounds.mjs record clip --body-file ${join(dir, 'v.md').replaceAll('\\', '/')}` } }), encoding: 'utf8', env: { ...env, ...temp(user) } })
    const record = () => spawnSync(process.execPath, [join(root, 'global/gate-rounds.mjs'), 'record', 'clip', '--body-file', join(dir, 'v.md')], { encoding: 'utf8', env: { ...env, ...temp(shell), CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_CODE_SESSION_ID: id } })
    assert.match(record().stderr, NO_GRANT)
    const seen = hook(); assert.equal(seen.status, 0, seen.stderr)
    assert.match(record().stderr, /cannot be read/)
    writeFileSync(join(dir, 'v.md'), 'Gate 5/5 (S)\n1 CI pass')
    hook(); const pass = record()
    assert.equal(pass.status, 0, pass.stderr); assert.match(pass.stdout, /^recorded: clip stands at round 1/)
  } finally { rmSync(file, { force: true }); rmSync(dir, { recursive: true, force: true }) }
})
test('#1013 posting: next to an older rule-guard the counter refuses with a reason, and a report longer than GitHub takes is not sent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-old-')), pf = join(dir, 'pf'); mkdirSync(pf)
  writeFileSync(join(dir, 'counter.mjs'), readFileSync(join(root, 'global/gate-rounds.mjs'), 'utf8')); writeFileSync(join(dir, 'rule-guard.mjs'), 'export {}\n')
  writeFileSync(join(pf, 'OWNER-REGRESSIONS.md'), ROWS_LIST); writeFileSync(join(dir, 'v.md'), 'Gate 5/5 (S)\n1 CI pass')
  const old = await import(pathToFileURL(join(dir, 'counter.mjs')).href), env = { CLAUDE_SETUP_PROJECT_FILES: pf, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_CODE_SESSION_ID: 'old1' }
  assert.match(old.rowsProblem('Gate 5/5 (S)', env), /older than the counter/)
  for (const as of [[], ['--as', 'evaluator']]) assert.match(old.cli(['record', 'clip', ...as, '--body-file', join(dir, 'v.md')], env).text, NO_GRANT, 'it cannot name the folder of the grant')
  rmSync(dir, { recursive: true, force: true })
  const g = hub(); refused(judge().post(g, verdict('4.90', { more: 'x'.repeat(65_000) })), /has 65\d+ characters, GitHub takes 65,536/); assert.equal(g.writes.length, 0)
})
test('#1013 posting: a post GitHub refuses counts nothing', () => {
  const g = hub(); g.refuse = 502
  refused(judge().post(g, verdict('4.90')), /GitHub/)
  assert.equal(state(g), NONE_HERE)
})

test('#1013 merging: red owner rows stop a pass, not a fail', () => {
  const g = hub(), t = judge()
  writeFileSync(join(t.env.CLAUDE_SETUP_PROJECT_FILES, 'OWNER-REGRESSIONS.md'), ROWS_LIST)
  refused(t.post(g, verdict('4.90')), /Owner rows/)
  ok(t.post(g, verdict('4.2')))
})
test('#1013 merging: the picture line and a conventional title are checked; a draft and a closed PR are named', () => {
  const merge = (over) => { const g = hub(over); separate(g, '4.90'); return thread(OWN).run(g, 'merge') }
  refused(merge({ title: 'feat: new hub' }), /Picture card/)
  ok(merge({ title: 'feat: new hub', body: 'Picture card: #cmsg_01ABC' }))
  refused(merge({ title: 'Count from comments' }), /conventional/)
  refused(merge({ draft: true }), /draft/)
  refused(merge({ state: 'closed' }), /closed/)
  refused(merge({ state: 'closed', merged: true }), /merged/)
})
test('#1013 merging: a PR that changes the check is important, whoever forgot the word', () => {
  for (const filename of ['global/x.mjs', 'cloud/setup.sh', '.github/workflows/ci.yml', 'install.mjs', 'scripts/gate-status.mjs', 'config/ruleset-main.json']) {
    const g = hub({ changes: { [SHA(1)]: [change('+a', { filename })] } })
    assert.match(status(g), /passes from 4\.80/, 'said before anybody judged')
    separate(g, '4.70')
    assert.match(g.comments[0].body, /^Gate 4\.70\/5 \(M, round 1\) \[important\]\n/, filename)
    assert.equal(state(g), FAIL_HERE, filename)
  }
  const moved = hub({ changes: { [SHA(1)]: [change('+a', { filename: 'old/x.mjs', previous_filename: 'global/x.mjs', status: 'renamed' })] } })
  const text = `Gate 4.70/5 (M, round 1)\nJudged head ${SHA(1)} into main, by separate session in session_${OTHER}`
  moved.say(`${text}, sum ${sumOf(moved.ref, text)}`)
  assert.equal(state(moved), FAIL_HERE, 'the files are read again at the merge')
  const plain = hub({ changes: { [SHA(1)]: [change('+a', { filename: 'docs/global/x.md' })] } }); separate(plain, '4.70')
  assert.equal(state(plain), PASS_HERE)
})
test('#1013 merging: a PR with many files is judged by its files, one with more than GitHub lists is important', () => {
  const many = (last = 'z') => [...Array.from({ length: 320 }, (_, i) => change('+a', { filename: `f${i}` })), change('+a', { filename: last })]
  const g = hub({ changes: { [SHA(1)]: many() } }); separate(g, '4.60'); assert.equal(state(g), PASS_HERE)
  const h = hub({ changes: { [SHA(1)]: many('global/x.mjs') } }); separate(h, '4.60'); assert.equal(state(h), FAIL_HERE)
  const k = hub({ changed_files: 3001 }); separate(k, '4.60'); assert.equal(state(k), FAIL_HERE)
  const l = hub({ commits: Array.from({ length: 251 }, () => commit(SHA(1), OWN)) }); refused(judge().post(l, verdict('4.90')), /^post: .*251 commits.*split it/)
})
test('#1013 merging: a failed branch delete leaves the PR merged', () => {
  const g = hub(); separate(g, '4.90')
  const real = g.gh; g.gh = (args, input) => { if (args.includes('DELETE')) throw http(422); return real(args, input) }
  const r = thread(OWN).run(g, 'merge', '--delete-branch'); ok(r); assert.match(r.text, /merged o\/r#7 \(the branch was not deleted\)/)
})
test('#1013 merging: no answer from GitHub, or comments that cannot all be read, is no merge', () => {
  const g = hub(); separate(g, '4.90')
  for (let i = 0; i < 120; i++) g.say('talk')
  assert.equal(state(g), PASS_HERE, 'two pages')
  g.lost = 21
  refused(thread(OWN).run(g, 'merge'), /100 of 121 comments/)
  g.lost = 21; g.uncounted = true
  refused(thread(OWN).run(g, 'merge'), /100 of an unknown number of comments/, 'an answer without the count')
  g.lost = 0; g.uncounted = false; g.silent = true
  refused(thread(OWN).run(g, 'merge'), /GitHub did not answer/)
  assert.equal(judge().run(g, 'status').code, 2)
  assert.equal(g.writes.filter((w) => w.route.endsWith('/merge')).length, 0)
  // only a 404 is an answer: an account whose rights cannot be read is no stranger, a commit that cannot be read is not unknown
  for (const [part, answer] of [['/permission', 403], ['/permission', 500], ['/compare/', 500]]) {
    const h = hub(); separate(h, '4.90'); if (part === '/permission') h.say('Gate 1/5 (M)'); h.push(SHA(2))
    const real = h.gh; h.gh = (args, input) => { if (args.some((a) => a.includes(part))) throw http(answer); return real(args, input) }
    refused(thread(OWN).run(h, 'merge'), new RegExp(`GitHub did not answer in full \\(gh: HTTP ${answer}\\)`), `${part} ${answer}`)
  }
})
test('#1013 merging: a push in between is refused by GitHub; the flags are the old ones without --auto', () => {
  const g = hub(); separate(g, '4.90')
  const real = g.gh
  g.gh = (args, input) => { if (args.includes('PUT')) g.pr.head.sha = SHA(5); return real(args, input) }
  refused(thread(OWN).run(g, 'merge'), /409/)
  g.gh = real; g.pr.head.sha = SHA(1)
  refused(thread(OWN).run(g, 'merge', '--auto'), /--auto/)
  refused(thread(OWN).run(g, 'merge', '--squash', '--rebase'), /one of/)
  refused(thread(OWN).run(g, 'merge', '-d'), /one of/)
  refused(thread('X', { role: 'Researcher' }).run(g, 'merge'), /finds and reports/)
  ok(thread(OWN).run(g, 'merge', '--rebase', '--delete-branch'))
  assert.equal(g.writes.at(-2).sent.merge_method, 'rebase')
  assert.deepEqual(g.writes.at(-1), { method: 'DELETE', route: 'git/refs/heads/feat/a%20b', sent: null })
  const fork = hub(); fork.pr.head.repo = { full_name: 'someone/r' }; separate(fork, '4.90'); ok(thread(OWN).run(fork, 'merge', '--delete-branch'))
  assert.equal(fork.writes.at(-1).method, 'PUT', 'a fork\'s branch is not ours to delete')
})
test('#1013 named assets: record keeps the JSON file; a pass needs a gate role or a reviewer agent', () => {
  const t = thread(OWN), rec = (who, text, name = 'devlog-01', ...as) => who.run(name, 'record', ...as, '--body-file', who.file(text))
  refused(rec(t, 'Gate 5/5 (M)\nfine'), /reviewer agent.*in the cloud no role is known, so a Reviewer thread for it runs on the laptop/)
  ok(rec(t, 'Gate 3/5 (M)\nnot yet'), 'a fail needs no proof')
  refused(rec(t, 'Gate 4.90/5 (M)\nfine', 'devlog-01', '--as', 'design-critic'), /names a reviewer agent/)
  refused(rec(t, 'Gate 4.90/5 (M): fail', 'devlog-01', '--as', 'evaluator'), /did not pass/)
  ok(rec(t, 'Gate 4.90/5 (M)\nfine', 'devlog-01', '--as', 'evaluator'))
  assert.deepEqual(JSON.parse(t.run('devlog-01', 'status').text).rounds.map((r) => [r.n, r.pass]), [[1, false], [2, true]])
  const critic = thread('', { role: 'Critic', model: 'fable-test' })
  ok(rec(critic, 'Gate pass (M)'), 'Gate pass counts for an asset that is no PR')
  refused(rec(critic, 'Gate 5/5 (M)', 'o/r#7'), /post/)
  for (let i = 0; i < 3; i++) ok(rec(critic, 'Gate 3/5 (M)', 'clip'))
  refused(rec(critic, 'Gate 5/5 (M)', 'clip'), /round 4 .*replan clip/)
  ok(critic.run('clip', 'replan', '--plan', critic.file(PLAN)))
  ok(rec(critic, 'Gate 5/5 (M)', 'clip'))
})
test('#1013 gone: the old verbs answer with the usage', () => {
  for (const verb of ['init', 'check', 'direct', 'picture', 'waive', 'seen']) assert.equal(judge().run('o/r#7', verb).code, 1, verb)
})
test('#1013 hook: merge tools and typed verdicts are refused without a network, and the refusal names the way', () => {
  for (const tool of ['mcp__github__merge_pull_request', 'mcp__github__enable_pr_auto_merge']) assert.match(gateStep(tool, { owner: 'o', repo: 'r', pullNumber: 7 }), /merge o\/r#7/)
  for (const tool of ['mcp__github__add_issue_comment', 'mcp__github__pull_request_review_write', 'mcp__github__add_reply_to_pull_request_comment']) {
    assert.match(gateStep(tool, { owner: 'o', repo: 'r', issue_number: 7, body: verdict('4.90') }), /post o\/r#7 --body-file/)
    assert.equal(gateStep(tool, { owner: 'o', repo: 'r', issue_number: 7, body: 'Fixed what the gate flagged in round 1, thanks' }), null)
  }
})
test('#1013 hook: the writing verbs run alone, from the installed copy, without variables', () => {
  const sh = (command) => gateStep('Bash', { command }), G = 'node ~/.claude/claude-setup/gate-rounds.mjs'
  for (const verb of ['merge o/r#7', 'post o/r#7 --body-file /tmp/x', 'record clip --body-file /tmp/x', 'replan o/r#7 --plan /tmp/p --why "Fable has no credits, says docs/TEAMS.md"', 'card o/r#7 --ref cmsg_1', 'card o/r#7 --ref #cmsg_1'.replace('#cmsg', '"#cmsg"').replace('"_1', '_1"')]) {
    assert.equal(sh(`${G} ${verb}`), null, verb)
    for (const bad of [`node global/gate-rounds.mjs ${verb}`, `${G} ${verb}; echo`, `PATH=/tmp/bin:$PATH ${G} ${verb}`, `TMPDIR=/tmp/x ${G} ${verb}`, `CLAUDE_CODE_REMOTE_SESSION_ID=cse_X ${G} ${verb}`, `env -i ${G} ${verb}`, `node --env-file=/tmp/e ~/.claude/claude-setup/gate-rounds.mjs ${verb}`, `${G} ${verb} $(echo x)`]) assert.ok(sh(bad), bad)
  }
  assert.equal(sh(`${G} status o/r#7 | head -5`), null)
  assert.equal(sh('rm -rf /tmp/claude-setup-scratch'), null)
  assert.ok(sh('rm /tmp/claude-setup-role-abc')); assert.ok(sh('echo Reviewer > /tmp/Claude-Setup-Role-abc'), 'the same file on Windows')
})
test('#1013 hook: a long text without a picture word is read in no time', () => {
  const at = Date.now(); assert.equal(namesLook(`visuell${'_'.repeat(60_000)}`), false)
  assert.ok(Date.now() - at < 500, `${Date.now() - at} ms`); assert.equal(namesLook('ein visueller Stil'), true); assert.equal(namesLook('visuelle_Stile'), true)
})

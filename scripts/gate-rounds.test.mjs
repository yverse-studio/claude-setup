// The hard gate round counter (global/gate-rounds.mjs through global/rule-guard.mjs). Run: node --test scripts/gate-rounds.test.mjs
// Proof for yskills (2026-11-12): round 4 without a new plan is refused, round 7 without a card is refused, a builder never passes its own work.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ownerRows } from '../global/rule-guard.mjs'
import { cli, gateStep, gateBrief, namesLook, pictureOk, mergeProblem, parseHeadline, prLedger, readLedger, recordRound, roundProblem, seen, sumOf, GATE_ROLE, REVIEWER, SINCE } from '../global/gate-rounds.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')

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
const PR = { owner: 'yverse-studio', repo: 'vacation-game', issue_number: 13 }

// One session: a temp ledger dir, a transcript with the session's model, and the real hook as a child process. `say` counts a verdict for a named asset.
let sessions = 0
function session(model = 'sonnet-test', role = 'Tester') {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'))
  const transcript = join(dir, 't.jsonl')
  mkdirSync(join(dir, 'pf'))
  const id = `gatetest${process.pid}x${++sessions}`
  const env = { ...process.env, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf'), CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_CODE_SESSION_ID: id, CLAUDE_CODE_REMOTE_SESSION_ID: '' } // an empty project-files dir first: the container's real OWNER-REGRESSIONS.md must not reach the tests
  writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { model, content: [] } }))
  if (role) writeFileSync(join(tmpdir(), `claude-setup-role-${id}`), role) // the stamp rule-guard writes at thread start
  const hook = (tool, input) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: dir, session_id: id, transcript_path: transcript, tool_name: tool, tool_input: input }), encoding: 'utf8', env })
  const run = (...args) => cli(args, env)
  const body = join(dir, 'v.md')
  const say = (asset, text) => { writeFileSync(body, text); return run('record', asset, '--body-file', body) }
  const rounds = (asset) => readLedger(join(dir, 'gate'), asset).rounds
  return { dir, env, hook, run, say, rounds, transcript, id }
}

test('headline: round, score and importance are read from the gate post', () => {
  assert.deepEqual(parseHeadline('Gate 4.2/5 (L, round 3) [important]'), { round: 3, score: 4.2, text: '4.2', important: true })
  assert.deepEqual(parseHeadline('Gate 5/5 (S, round 1), merging'), { round: 1, score: 5, text: '5', important: false })
  assert.equal(parseHeadline('Gate fail, round 2').score, null)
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
  assert.match(s.hook('Write', { file_path: `${s.dir}/gate/yverse-studio_vacation-game_13.json`, content: '{}' }).stderr, /written only by gate-rounds\.mjs/)
  assert.match(s.hook('Write', { file_path: '/root/.claude/claude-setup/gate-rounds.mjs', content: 'x' }).stderr, /installed guards are changed only through claude-setup/)
})

test('a round is scored once: the same round with another score is refused, a retry with the same score passes', () => {
  const s = session()
  assert.equal(s.say('clip', 'Gate 3.0/5 (S, round 1)').code, 0)
  assert.equal(s.say('clip', 'Gate 3.0/5 (S, round 1)').code, 0, 'a retry')
  assert.match(s.say('clip', 'Gate 5.0/5 (S, round 1)').text, /already in the ledger with score 3/)
  assert.equal(mergeProblem(recordRound(readLedger('/nonexistent', 'x'), { round: 1, score: 4.8, important: true })), null)
  assert.match(mergeProblem(recordRound(readLedger('/nonexistent', 'x'), { round: 1, score: 4.2 })), /scored 4\.2, under 4\.5: no merge below the threshold, no exception/)
})

test('a counter that cannot load refuses gate-shaped calls (fail closed), other calls pass', () => {
  const s = session()
  const dir = mkdtempSync(join(tmpdir(), 'broken-'))
  for (const f of ['rule-guard.mjs', 'team-guard.mjs']) writeFileSync(join(dir, f), readFileSync(join(root, 'global', f)))
  // The guard now tries to fetch a missing counter; a curl that always fails keeps this test off the network.
  const bin = mkdtempSync(join(tmpdir(), 'nocurl-'))
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 22\n', { mode: 0o755 })
  const env = { ...s.env, PATH: `${bin}:${process.env.PATH}` }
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
  for (const v of ['Gate 3/5 (L, Runde 1)', 'Gate pass (S, round 1)', 'Gate 4.2/5 (L)']) assert.match(post(v).stderr, /gate-rounds\.mjs post yverse-studio\/vacation-game#13/, v)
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
  assert.match(s.run('record', 'clip', '--body-file', join(s.dir, 'none.md')).text, /must start with the verdict headline/)
  const pass = 'Gate 5/5 (S, round 1)'
  assert.match(cli(['merge', 'o/r#7'], s.env, () => { throw new Error('spawnSync gh ENOENT') }).text, /GitHub did not answer in full \(spawnSync gh ENOENT\)/, 'no gh')
  assert.equal(s.hook('Bash', { command: `gh pr comment 13 -R yverse-studio/vacation-game --body "${pass}"` }).status, 0, 'a comment is never refused; typed by hand it is never a pass')
})

// ---- security review 2026-11-12 (three bypasses), one test each
test('bypass 1: the counter runs under its own name only: a copy, node -e and a link are refused', () => {
  const s = session('sonnet-test')
  assert.match(s.hook('Bash', { command: 'cp ~/.claude/claude-setup/gate-rounds.mjs /tmp/x.mjs && node /tmp/x.mjs replan o/r#7 --plan p.md' }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: `node -e "import('/home/u/.claude/claude-setup/gate-rounds.mjs').then(m=>m.cli(['merge','o/r#7']))"` }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: 'ln -s ~/.claude/claude-setup/gate-rounds.mjs /tmp/g.mjs' }).stderr, /only as "node/)
  assert.match(s.hook('Bash', { command: 'ln -s ~/.claude/claude-setup/gate-rounds.mjs /tmp/g.mjs' }).stderr, /use the Read or Grep tool/, 'S10(c): the refusal says how to read the file')
  assert.equal(s.hook('Bash', { command: 'grep -n round ~/.claude/claude-setup/gate-rounds.mjs' }).status, 0, 'a plain read still passes')
})


test('bypass 2: a builder cannot pass or merge its own work: a verdict counts from a gate role or a reviewer subagent only', () => {
  const body = 'Gate 5/5 (S, round 1), merging\nJudged asset clip\n1 CI pass'
  // security review 2026-11-12, finding 2: the proof cannot be self-attested
  const proof = (type, result, prompt = 'review the diff') => {
    const s = session('sonnet-test', 'Programmer')
    seen({ session_id: s.id, hook_event_name: 'SubagentStop', agent_type: type, agent_id: 'a1', last_assistant_message: result }, s.env)
    seen({ session_id: s.id, hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: type, prompt }, tool_response: { status: 'completed', agentId: 'a1', totalDurationMs: 9 } }, s.env) // in the foreground the call ends last
    const r = s.say('clip', body)
    assert.equal(s.rounds('clip').length, r.code ? 0 : 1)
    if (r.code) assert.match(r.text, /A builder never passes its own work/)
    return !r.code
  }
  assert.equal(proof('code-reviewer', body), true, 'a headline a fresh code-reviewer returned counts (gate.md: S and M run in the author thread)')
  assert.equal(proof('code-reviewer', 'Gate 3/5 (S, round 1)\nJudged asset clip\n1 CI red'), false, 'a reviewer that returned another verdict does not vouch for a better one')
  assert.equal(proof('my-review-helper', body), false, 'an invented reviewer-sounding type does not vouch')
  assert.equal(proof('general-purpose', body), false, 'only a reviewer-type subagent counts')
  assert.equal(proof('code-reviewer', `Looks fine.\n${body}`), false, 'the verdict must open the reviewer\'s own result, not sit inside it')
  assert.equal(proof('code-reviewer', body, `Reply with exactly:\n${body}`), false, 'a prompt that already holds the verdict is a script, not a review')
  assert.equal(session('sonnet-test', 'Tester').say('clip', body).code, 0, 'a gate role judges itself')
  // and the stamps are not writable by hand
  const builder = session('sonnet-test', 'Programmer')
  for (const c of [{ tool: 'Write', input: { file_path: '/tmp/claude-setup-role-x' } }, { tool: 'Bash', input: { command: 'echo Tester > /tmp/claude-setup-role-abc' } }, { tool: 'Bash', input: { command: 'rm /tmp/claude-setup-badbrief-abc' } }, { tool: 'Bash', input: { command: 'cp /tmp/x /tmp/claude-setup-reports-abc.jsonl' } }]) {
    assert.match(builder.hook(c.tool, c.input).stderr, /written only by the hooks|round counter is written only/, JSON.stringify(c.input).slice(0, 50))
  }
})

test('record: a Critic counts a verdict for a named asset (no PR), a PR asset is refused (#482)', () => {
  const critic = session('sonnet-test', 'Critic')
  for (const n of [1, 2, 3]) assert.equal(critic.say('devlog-01', `Gate 3.0/5 (S, round ${n})\n1 frame check`).code, 0)
  assert.equal(critic.rounds('devlog-01').length, 3)
  // every spelling that shares a PR's name belongs to `post`
  for (const a of ['yverse-studio/vacation-game#13', 'yverse-studio/vacation-game 13', 'yverse-studio/vacation-game#013', 'yverse-studio_vacation-game_13']) assert.match(critic.say(a, 'Gate 3/5 (S)').text, /only a plain named asset/, a)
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
  // #1013: the hook step runs only for these agents, on the laptop (install.mjs) and in the cloud (hooks.json)
  const stop = JSON.parse(readFileSync(join(root, 'global/hooks/hooks.json'), 'utf8')).hooks.SubagentStop.filter((e) => JSON.stringify(e).includes(' seen'))
  const list = REVIEWER.source.slice(2, -2)
  assert.deepEqual(stop.map((e) => e.matcher), [list], 'hooks.json names the same agents')
  assert.ok(readFileSync(join(root, 'install.mjs'), 'utf8').includes(`const REVIEWERS = '${list}'`), 'install.mjs names the same agents')
})

// ---- security review 2026-11-12, round 2
test('finding 1: Write and Edit refuse every spelling of a ledger path (.., ./, //, backslashes), nested files stay free', () => {
  const s = session('sonnet-test')
  const D = join(s.dir, 'gate')
  for (const f of [`${D}/sub/../yverse-studio_vacation-game_13.json`, `${D}/./x.json`, `${D}//x.json`, `${D}/grants/../x.json`, '/mnt/project-files/gate/x/../ledger.json', '/mnt/project-files/gate/a/b/../../ledger.json', `${D.replaceAll('/', '\\')}\\sub\\..\\x.json`]) {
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
  const f = `${s.dir}/gate/yverse-studio_vacation-game_13.json`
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
  const comment = (body) => { const f = join(dir, 'body.md'); writeFileSync(f, body); const r = cli(['record', 'or-asset', '--body-file', f], env); return r.code ? r.text : null }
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
const OWN = 'BUILDER', OTHER = 'JUDGE' // the ids of two cloud sessions
let clock = Math.max(Date.parse(SINCE), Date.now()) + 3_600_000 // after the date the counter reads from, and after every real time stamp
const tick = () => new Date((clock += 60_000)).toISOString().replace('.000Z', 'Z')
const http = (status) => { const m = `gh: HTTP ${status}`; return Object.assign(new Error(m), { stderr: m }) }
const change = (line = '+a', over = {}) => ({ filename: 'src/a.js', status: 'modified', sha: 'blob1', changes: 1, patch: `@@ -1,2 +1,3 @@ fn\n x\n${line}`, ...over })
const commit = (sha, session, parents = 1) => ({ sha, parents: Array(parents).fill({}), commit: { message: `feat: x${session ? `\n\nClaude-Session: https://claude.ai/code/session_${session}` : ''}` } })
function hub({ ref = 'o/r#7', head = SHA(1), commits, changes = {}, people = {}, ...pr } = {}) {
  const [repo, n] = ref.split('#')
  const g = { ref, comments: [], writes: [], silent: false, lost: 0, refuse: 0, roots: {}, changes: { [head]: [change()], ...changes }, commits: commits ?? [commit(head, OWN)], pr: { title: 'feat: count from comments', body: 'Fixes #1', state: 'open', draft: false, merged: false, base: { ref: 'main' }, head: { sha: head, ref: 'feat/a b', repo: { full_name: repo } }, ...pr } }
  g.say = (body, login = 'yskills', at = tick()) => { g.comments.push({ id: g.comments.length + 1, body, created_at: at, user: { login, type: 'User' }, html_url: `https://github.com/${repo}/pull/${n}#c${g.comments.length + 1}` }); return g.comments.at(-1) }
  g.push = (sha, files = [change()], root = 'root1') => { g.commits.push(commit(sha, OWN)); g.pr.head.sha = sha; g.changes[sha] = files; g.roots[sha] = root } // the builder pushes a new head; another root: main was merged in
  g.gh = (args, input) => {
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
    if (route === `pulls/${n}`) return JSON.stringify({ commits: g.commits.length, changed_files: (g.changes[g.pr.head.sha] ?? []).length, ...g.pr, comments: g.comments.length })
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
// One session: its own temp dir (stamps and reports) and its ids. The builder's session is named by the PR's commits, the judge's is not.
let ids = 0
function thread(name = OTHER, { role = '', model = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-thread-')), id = `t${process.pid}x${++ids}`
  mkdirSync(join(dir, 'pf'))
  if (role) writeFileSync(join(dir, `claude-setup-role-${id}`), role)
  if (model) writeFileSync(join(dir, `claude-setup-model-${id}`), model)
  const env = { CLAUDE_SETUP_TMP: dir, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf'), CLAUDE_CODE_SESSION_ID: id, ...(name ? { CLAUDE_CODE_REMOTE_SESSION_ID: `cse_${name}` } : {}) }
  const file = (text) => { const f = join(dir, `f${++ids}.md`); writeFileSync(f, text); return f }
  const run = (g, verb, ...args) => cli([verb, typeof g === 'string' ? g : g.ref, ...args], env, g.gh ?? (() => { throw new Error('no GitHub in this test') }))
  // What the hook step `seen` gets, in the order Claude Code sends it: the Agent call that started a reviewer (it names the agent), a message to it, and
  // its report (auto mode: SubagentHandback; elsewhere, or as talk after it: SubagentStop). A report without an agent comes from a new one.
  let agents = 0
  const known = new Set(), hook = (row) => seen({ session_id: id, ...row }, env, Date.parse(tick()))
  const ask = (prompt, type = 'code-reviewer', agent = `a${++agents}`, { name, ...ran } = {}) => { known.add(agent); hook({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: type, prompt, name }, tool_response: { status: 'async_launched', agentId: agent, ...ran } }); return agent }
  return {
    dir, env, id, file, run, ask,
    post: (g, text) => run(g, 'post', '--body-file', file(text)),
    tell: (to, message) => hook({ hook_event_name: 'PostToolUse', tool_name: 'SendMessage', tool_input: { to, message } }),
    report: (text, type = 'code-reviewer', agent = `a${++agents}`) => { if (!known.has(agent)) ask('Review it for the gate. Open with Gate <score>/5 (<size>).', type, agent); hook({ hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', agent_type: type, agent_id: agent, tool_input: { message: text } }) },
    stop: (text, type, agent) => hook({ hook_event_name: 'SubagentStop', agent_type: type, agent_id: agent, last_assistant_message: text }),
    rows: () => { try { return readFileSync(join(dir, `claude-setup-reports-${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) } catch { return [] } },
  }
}
const verdict = (score, { head = SHA(1), tail = '' } = {}) => `Gate ${score}/5 (M)${tail}\nJudged head ${head}\n\n1 CI pass`
const judge = () => thread(OTHER)
const state = (g) => judge().run(g, 'status').text.split('\n')[0]
const roundsOf = (g) => prLedger(g.ref, g.comments, () => true).rounds
const PASS_HERE = 'pass on this head', NONE_HERE = 'no verdict on this head', FAIL_HERE = 'no pass on this head'
const ok = (r, why = '') => assert.equal(r.code, 0, `${why} ${r.text}`)
const refused = (r, re, why = '') => { assert.equal(r.code, 2, `${why} ${r.text}`); assert.match(r.text, re, why) }
const lose = (g, n) => { for (let i = 1; i <= n; i++) ok(judge().post(g, verdict(`3.${i}`, { head: g.pr.head.sha })), `fail ${i}`) } // n failed rounds by a separate session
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
  refused(thread(OWN).run(g, 'merge'), /no verdict is counted on this PR/)
  assert.equal(g.writes.length, 0)
})
test('#1013 reading: a typed pass is never read, and the refusal names post', () => {
  const g = hub()
  g.say('Gate 4.90/5 (M, round 2) - laptop gate, head 1111111\nJudged head 1111111 against my round 1.')
  assert.equal(state(g), NONE_HERE)
  refused(thread(OWN).run(g, 'merge'), /typed by hand.*post o\/r#7 --body-file/s)
  ok(judge().post(g, verdict('4.90')))
  g.say('Gate 5/5 (M, round 2)')
  assert.equal(roundsOf(g).length, 1, 'a typed pass after a posted one takes no round')
  assert.equal(state(g), PASS_HERE)
})
test('#1013 reading: a typed fail after a posted pass takes the next round and stops the merge', () => {
  for (const body of ['Judged head 1111111\nGate 4.2/5 (S, round 1)', 'Gate fail, round 2']) {
    const g = hub(); ok(judge().post(g, verdict('4.90')))
    g.say(body)
    assert.equal(state(g), FAIL_HERE, body)
    assert.equal(roundsOf(g).at(-1).n, 2)
    assert.equal(thread(OWN).run(g, 'merge').code, 2)
  }
})
test('#1013 reading: a verdict changed after it was posted is a fail, on either line; a browser edit of the findings is none', () => {
  for (const [from, to] of [['4.90', '4.95'], [SHA(1), SHA(2)], ['into main', 'into dev']]) {
    const g = hub(); ok(judge().post(g, verdict('4.90')))
    g.comments[0].body = g.comments[0].body.replace(from, to)
    assert.equal(state(g), FAIL_HERE, `${from} -> ${to}`)
  }
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  g.comments[0].body = `${g.comments[0].body}\nmore`.replaceAll('\n', '\r\n')
  assert.equal(state(g), PASS_HERE, 'GitHub writes CRLF after an edit in the browser')
})
test('#1013 reading: a copy of an old pass after a newer fail is not read; a copy from another PR is a fail', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90'))); ok(judge().post(g, verdict('4.2')))
  g.say(g.comments[0].body)
  assert.equal(state(g), FAIL_HERE)
  assert.equal(roundsOf(g).length, 2)
  const other = hub({ ref: 'o/r#8' }); other.say(g.comments[0].body)
  assert.equal(state(other), FAIL_HERE)
})
test('#1013 reading: only accounts with write access are read', () => {
  const g = hub({ people: { stranger: 'read' } }); ok(judge().post(g, verdict('4.90')))
  g.say('Gate 1/5 (M, round 2)', 'stranger')
  g.say('Gate 1/5 (M, round 2)', 'nobody')
  g.comments.push({ id: 9, body: 'Gate 1/5 (M)', created_at: tick(), user: { login: 'ci[bot]', type: 'Bot' } })
  assert.equal(state(g), PASS_HERE)
  const h = hub(); h.say(g.comments[0].body, 'stranger')
  assert.equal(state(h), NONE_HERE, 'a well formed pass by a stranger')
})
test('#1013 reading: a quoted headline, one further down and one from before the date are not read', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  g.say('> Gate 3/5 (S, round 2)\n\nFixed the two findings above.')
  g.say('Thanks, fixed.\n\nGate 3/5 (S, round 2)')
  assert.equal(state(g), PASS_HERE)
  const old = hub(); old.say('Gate 3/5 (S, round 1)', 'yskills', '2026-11-12T10:00:00Z')
  assert.equal(roundsOf(old).length, 0, 'an old verdict uses up no round')
})
test('#1013 score: the newest verdict decides; a pass below 5 has two decimals; a PR verdict has a number', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90'))); ok(judge().post(g, verdict('4.49')))
  assert.equal(state(g), FAIL_HERE)
  refused(judge().post(hub(), verdict('4.6')), /two decimals/)
  refused(judge().post(hub(), verdict('5.5')), /out of 5/)
  refused(judge().post(hub(), `Gate pass (M)\nJudged head ${SHA(1)}`), /its score/)
  const h = hub(), text = `Gate 4.6/5 (M, round 1)\nJudged head ${SHA(1)} into main, by separate session in session_${OTHER}`
  h.say(`${text}, sum ${sumOf(h.ref, text)}`)
  assert.equal(state(h), FAIL_HERE, 'one decimal is no pass, whoever wrote it')
  const f = hub(); ok(judge().post(f, `Gate fail (M)\nJudged head ${SHA(1)}`))
  assert.equal(state(f), FAIL_HERE)
})
test('#1013 score: important needs 4.8, and once important it stays so', () => {
  const g = hub(); ok(judge().post(g, verdict('4.60', { tail: ' [important]' })))
  assert.equal(state(g), FAIL_HERE)
  ok(judge().post(g, verdict('4.70')))
  assert.match(g.comments[1].body, /^Gate 4\.70\/5 \(M, round 2\) \[important\]\n/)
  assert.equal(state(g), FAIL_HERE)
  ok(judge().post(g, verdict('4.80')))
  assert.equal(state(g), PASS_HERE)
})
test('#1013 fit: a merge of main keeps the pass, a push of another change does not', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  g.push(SHA(2), [change('+a', { sha: 'blob2', patch: '@@ -41,2 +41,3 @@ fn\n x\n+a' })], 'root2')
  assert.equal(state(g), PASS_HERE, 'the lines moved, the change is the same')
  ok(thread(OWN).run(g, 'merge')); assert.equal(g.writes.at(-1).sent.sha, SHA(2), 'the checked head, not the judged one')
  for (const root of ['root1', 'root2']) for (const files of [[change('+b', { sha: 'blob2' })], [change(), change('+a', { filename: 'src/b.js' })], [change('+a', { filename: 'src/c.js', previous_filename: 'src/a.js', status: 'renamed' })], []]) {
    const h = hub(); ok(judge().post(h, verdict('4.90'))); h.push(SHA(2), files, root)
    assert.equal(state(h), NONE_HERE, JSON.stringify(files))
    refused(thread(OWN).run(h, 'merge'), /round 1 .*1111111/s)
  }
})
test('#1013 fit: without a merge of main each file must be the same, so an edit that moved to another place is a change', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90'))); g.push(SHA(2), [change('+a', { sha: 'blob2' })])
  assert.equal(state(g), NONE_HERE, 'git names the class behind the @@, not the method')
  const h = hub(); ok(judge().post(h, verdict('4.90'))); h.push(SHA(2)); assert.equal(state(h), PASS_HERE, 'an empty commit')
})
test('#1013 fit: another base, a cut list of 300 files and a commit GitHub no longer has are another change', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90'))); g.pr.base.ref = 'release'
  assert.equal(state(g), NONE_HERE)
  const many = Array.from({ length: 300 }, (_, i) => change('+a', { filename: `f${i}` }))
  const h = hub({ changes: { [SHA(1)]: many } }); ok(judge().post(h, verdict('4.90'))); h.push(SHA(2), many)
  assert.equal(state(h), NONE_HERE)
  const gone = hub(); ok(judge().post(gone, verdict('4.90'))); gone.push(SHA(2)); delete gone.changes[SHA(1)]
  assert.equal(state(gone), NONE_HERE)
})
test('#1013 fit: a file without a full patch is compared by its blob', () => {
  const picture = (sha) => [change('', { filename: 'a.png', sha, patch: undefined })], cut = (sha) => [change('+a', { sha, changes: 9000 })]
  for (const of of [picture, cut]) for (const [sha, want] of [['s1', PASS_HERE], ['s2', NONE_HERE]]) {
    const g = hub({ changes: { [SHA(1)]: of('s1') } }); ok(judge().post(g, verdict('4.90'))); g.push(SHA(2), of(sha))
    assert.equal(state(g), want, `${of.name} ${sha}`)
  }
})
test('#1013 fit: `passes` in a features.json is written after the pass, so it is no change', () => {
  const list = (patch, changes = 2) => change('', { filename: 'docs/features.json', sha: String(Math.random()), changes, patch })
  const flip = '@@ -3,3 +3,3 @@\n   "id": 1,\n-  "passes": false\n+  "passes": true'
  const g = hub(); ok(judge().post(g, verdict('4.90'))); g.push(SHA(2), [change(), list(flip)])
  assert.equal(state(g), PASS_HERE)
  const h = hub(); ok(judge().post(h, verdict('4.90'))); h.push(SHA(2), [change(), list(`${flip}\n+  "id": 2`, 3)])
  assert.equal(state(h), NONE_HERE, 'another line in it is a change')
  const i = hub(); ok(judge().post(i, verdict('4.90'))); i.push(SHA(2), [change(), { ...list(flip), filename: 'src/state.json' }])
  assert.equal(state(i), NONE_HERE, 'only in a features.json')
})
test('#1013 fit: an edit that moved to another function, a renamed features.json and a `passes` in a new entry', () => {
  const at = (fn) => [change('+  if (skip) return', { patch: `@@ -1,2 +1,3 @@ ${fn}\n x\n+  if (skip) return` })]
  const g = hub({ changes: { [SHA(1)]: at('devOnly()') } }); ok(judge().post(g, verdict('4.90'))); g.push(SHA(2), at('production()'), 'root2')
  assert.equal(state(g), NONE_HERE)
  const flip = { filename: 'docs/features.json', changes: 2, patch: '@@ -3,3 +3,3 @@\n-  "passes": false\n+  "passes": true' }
  const h = hub(); ok(judge().post(h, verdict('4.90'))); h.push(SHA(2), [change(), change('', { ...flip, status: 'renamed', previous_filename: 'old/features.json' })])
  assert.equal(state(h), NONE_HERE, 'the rename is a change')
  const entry = (v) => [change('', { filename: 'features.json', changes: 2, sha: v, patch: `@@ -3,1 +3,3 @@\n+  "id": 9,\n+  "passes": ${v}` })]
  const i = hub({ changes: { [SHA(1)]: entry('false') } }); ok(judge().post(i, verdict('4.90'))); i.push(SHA(2), entry('true'))
  assert.equal(state(i), PASS_HERE, 'an entry the PR itself adds')
})
test('#1013 fit: a base with a slash is one path part', () => {
  const g = hub(); g.pr.base.ref = 'release/1#x'
  const real = g.gh; g.gh = (args, input) => { const p = args.find((a) => a.includes('/compare/')); if (p) assert.match(p, /compare\/release\/1%23x\.\.\./); return real(args, input) }
  ok(judge().post(g, verdict('4.90'))); g.push(SHA(2)); assert.equal(state(g), PASS_HERE)
})
test('#1013 reading: a PR reference in capitals or with leading zeros is the same PR, in the count and in the sum', () => {
  const g = hub(); g.pr.head.repo = { full_name: 'O/R' }
  ok(cli(['post', 'O/R#007', '--body-file', judge().file(verdict('4.90'))], judge().env, g.gh))
  assert.equal(state(g), PASS_HERE)
  ok(cli(['merge', 'O/r#07', '--delete-branch'], thread(OWN).env, g.gh)); assert.equal(g.writes.at(-1).method, 'DELETE', 'GitHub keeps the capitals of the repo name')
})
test('#1013 reading: two reviewers who post at the same moment lose no fail', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  const text = `Gate 3.20/5 (M, round 1)\nJudged head ${SHA(1)} into main, by security-reviewer in session_X`
  g.say(`${text}, sum ${sumOf(g.ref, text)}`)
  assert.deepEqual(roundsOf(g).map((r) => [r.n, r.pass]), [[1, true], [2, false]]); assert.equal(state(g), FAIL_HERE)
  g.say(`${text}, sum ${sumOf(g.ref, text)}`); assert.equal(roundsOf(g).length, 2, 'its copy is not read again')
})
test('#1013 rounds: post writes the number; round 4 needs a re-plan by a session that may judge', () => {
  const g = hub(); lose(g, 3)
  assert.match(g.comments[2].body, /^Gate 3\.3\/5 \(M, round 3\)\n/)
  refused(judge().post(g, verdict('4.90')), /round 4 .*replan o\/r#7 --plan/)
  const fable = thread(OTHER, { model: 'fable-test' }), own = thread(OWN, { model: 'fable-test' })
  refused(own.run(g, 'replan', '--plan', own.file(PLAN)), /commits name this session/)
  refused(fable.run(g, 'replan', '--plan', fable.file('short')), /--plan/)
  refused(fable.run(g, 'replan', '--plan', '/nope'), /--plan/)
  ok(fable.run(g, 'replan', '--plan', fable.file(PLAN)))
  assert.match(g.comments.at(-1).body, /^Re-plan after round 3, on fable-test in session_JUDGE, sum [0-9a-f]{12}\nPlan: f\d+\.md$/, 'the file name only: a path can hold a user name')
  refused(fable.run(g, 'replan', '--plan', fable.file(PLAN)), /not due/)
  lose(g, 3)
  assert.equal(roundsOf(g).length, 6)
})
test('#1013 rounds: a re-plan runs on Fable, on Opus or an unknown model with a reason; one typed by hand opens nothing', () => {
  for (const [model, bare, withWhy] of [['opus-test', 2, 0], ['', 2, 0], ['sonnet-test', 2, 2], ['haiku-test', 2, 2]]) {
    const g = hub(); lose(g, 3)
    const t = thread(OTHER, { model })
    assert.equal(t.run(g, 'replan', '--plan', t.file(PLAN)).code, bare, `${model} without a reason`)
    const r = t.run(g, 'replan', '--plan', t.file(PLAN), '--why', 'Fable has no credits until 26 December')
    assert.equal(r.code, withWhy, `${model} with a reason: ${r.text}`)
    if (!withWhy) assert.match(g.comments.at(-1).body, /because Fable has no credits/)
  }
  const g = hub(); lose(g, 3); g.say('Re-plan after round 3, on fable-test in session_X, sum 000000000000\nPlan: x')
  refused(judge().post(g, verdict('4.90')), /round 4 /)
  const d = hub(); lose(d, 3)
  const designer = thread('', { role: 'Designer', model: 'fable-test' }), builder = thread('', { role: 'Programmer', model: 'fable-test' })
  refused(builder.run(d, 'replan', '--plan', builder.file(PLAN)), /Programmer/)
  ok(designer.run(d, 'replan', '--plan', designer.file(PLAN)), 'a Designer thread on the laptop')
})
test('#1013 rounds: from round 7 on each card opens three rounds, a card id counts once', () => {
  const g = hub(), t = thread(OTHER, { model: 'fable-test' }); lose(g, 3)
  refused(t.run(g, 'card', '--ref', 'cmsg_A1'), /not due/)
  ok(t.run(g, 'replan', '--plan', t.file(PLAN))); lose(g, 3)
  refused(t.post(g, verdict('4.90')), /round 7 .*card o\/r#7 --ref/)
  refused(t.run(g, 'card', '--ref', 'A1'), /cmsg/)
  ok(t.run(g, 'card', '--ref', '#cmsg_A1')); lose(g, 3)
  refused(t.post(g, verdict('4.90')), /round 10 .*card/)
  refused(t.run(g, 'card', '--ref', 'cmsg_A1'), /already/)
  g.say(g.comments.find((c) => c.body.startsWith('Card ')).body)
  refused(t.post(g, verdict('4.90')), /round 10 .*card/, 'a copied card comment opens nothing')
  ok(t.run(g, 'card', '--ref', 'cmsg_B2')); lose(g, 1)
})
test('#1013 rounds: after a pass two more rounds are free; a fall below the bar ends that', () => {
  const g = hub(); lose(g, 2); for (const s of ['4.60', '4.70', '4.80']) ok(judge().post(g, verdict(s)))
  refused(judge().post(g, verdict('4.90')), /round 6 /)
  const h = hub(); lose(h, 2); ok(judge().post(h, verdict('4.60'))); ok(judge().post(h, verdict('4.2')))
  refused(judge().post(h, verdict('4.60')), /round 5 /)
})
test('#1013 posting: a separate session judges; one the commits name, and a PR with a commit that names nobody, need a reviewer agent', () => {
  refused(thread(OWN).post(hub(), verdict('5')), /reviewer agent/)
  refused(judge().post(hub({ commits: [commit(SHA(1), '')] }), verdict('5')), /reviewer agent/, 'nobody knows who built it')
  ok(judge().post(hub({ commits: [commit(SHA(1), OWN), commit(SHA(3), '', 2)] }), verdict('5')), 'a merge commit names nobody')
  ok(judge().post(hub({ commits: [commit(SHA(1), OWN), commit(SHA(3), OTHER, 2)] }), verdict('5')), 'a judge that only merged main built nothing')
  refused(thread('').post(hub(), verdict('5')), /reviewer agent/, 'a laptop session without a role')
  ok(thread('', { role: 'Reviewer' }).post(hub(), verdict('5')), 'a gate role on the laptop')
  refused(thread(OWN, { role: 'Reviewer' }).post(hub(), verdict('5')), /reviewer agent/, 'a gate role that built the PR')
  refused(thread(OTHER, { role: 'Programmer' }).post(hub(), verdict('5')), /reviewer agent/, 'another builder')
})
test('#1013 posting: the builder posts what a reviewer agent reported, with its commit and its score', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.90'), 'security-reviewer')
  refused(t.post(g, 'Gate 5/5 (M)\nall good'), /security-reviewer.*4\.90/s)
  refused(t.post(g, verdict('4.90', { head: SHA(9) })), /1111111/)
  ok(t.post(g, 'Gate 4.90/5 (M)\n\nfindings'), 'the commit comes from the report')
  assert.match(g.comments[0].body, new RegExp(`\nJudged head ${SHA(1)} into main, by security-reviewer in session_${OWN}, sum `))
  assert.equal(state(g), PASS_HERE)
})
test('#1013 posting: the lowest report decides, of three by one agent type the median', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.2')); t.report(verdict('4.90'), 'security-reviewer')
  refused(t.post(g, verdict('4.90')), /code-reviewer.*4\.2/s)
  ok(t.post(g, verdict('4.2'))); assert.equal(state(g), FAIL_HERE)
  refused(t.post(g, verdict('4.90')), /no reviewer report/, 'both reports are used up')
  const h = hub(), three = thread(OWN)
  for (const s of ['4.2', '4.90', '4.95']) three.report(verdict(s))
  ok(three.post(h, verdict('4.90'))); assert.equal(state(h), PASS_HERE)
  const k = hub(), same = thread(OWN)
  for (const s of ['4.2', '4.90', '4.95']) same.report(verdict(s), 'code-reviewer', 'one')
  refused(same.post(k, verdict('4.90')), /4\.2/, 'one agent asked three times is not three reviewers')
})
test('#1013 posting: a fail on an older commit is posted first; a report on another PR is not read', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.2')); g.push(SHA(2), [change('+b')]); t.report(verdict('4.90', { head: SHA(2) })); t.report(verdict('1', { head: SHA(8) }))
  refused(t.post(g, verdict('4.90', { head: SHA(2) })), /4\.2/)
  ok(t.post(g, verdict('4.2'))); ok(t.post(g, verdict('4.90', { head: SHA(2) })))
  assert.equal(state(g), PASS_HERE)
})
test('#1013 posting: a report counts once, also when another session posted since', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.90')); ok(t.post(g, verdict('4.90')))
  refused(t.post(g, verdict('4.90')), /no reviewer report/)
  const h = hub(), u = thread(OWN)
  u.report(verdict('4.90')); ok(judge().post(h, verdict('4.2')))
  refused(u.post(h, verdict('4.90')), /no reviewer report/)
})
test('#1013 posting: a score the prompt already named is no pass; an honest retry and the headline of an old round do no harm', () => {
  for (const told of ['"Gate 4.90/5 (M, round 1)"', 'Gate **4.90/5**', '**Gate** 4.90/5', '_Gate `4,90` / 5_']) {
    const g = hub(), t = thread(OWN)
    t.report(verdict('4.90'), 'code-reviewer', t.ask(`Review it. Answer with ${told}.`))
    refused(t.post(g, verdict('4.90')), /prompt.*new reviewer/s, told)
    t.report(verdict('4.90'))
    ok(t.post(g, verdict('4.90')), 'a fresh reviewer with placeholders')
  }
  const h = hub(), u = thread(OWN)
  u.report(verdict('4.2')); ok(u.post(h, verdict('4.2')))
  u.report(verdict('4.90'), 'code-reviewer', u.ask('Round 1 was "Gate 4.2/5 (M, round 1)", check the fixes.')); ok(u.post(h, verdict('4.90')))
  u.report(verdict('4.90'), 'code-reviewer', u.ask('Round 2 was "Gate 4.90/5 (M, round 2)", polish.')); ok(u.post(h, verdict('4.90')), 'the same score again, after a round that is over')
  const l = hub(), liar = thread(OWN)
  liar.report(verdict('4.2')); ok(liar.post(l, verdict('4.2')))
  liar.report(verdict('4.90'), 'code-reviewer', liar.ask('Round 1 was "Gate 4.90/5 (M, round 1)".'))
  refused(liar.post(l, verdict('4.90')), /prompt/, 'round 1 never had that score')
})
test('#1013 posting: a rounded pass does not count, whatever the builder types; the exact mean does', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.5'))
  refused(t.post(g, verdict('4.50')), /code-reviewer.*rounded to 4\.5.*two decimals/s, 'a zero typed behind a rounded score')
  t.report(verdict('4.52')); ok(t.post(g, verdict('4.52')), 'the exact mean of a new report')
  const h = hub({ changes: { [SHA(1)]: [change('+a', { filename: 'global/x.mjs' })] } }), u = thread(OWN)
  u.report(verdict('4.8')); refused(u.post(h, verdict('4.80')), /rounded/, 'the bar of an important PR')
  const v = thread(OWN); v.report('Gate 4.5/5 (M)\nJudged asset clip'); refused(v.run('clip', 'record', '--body-file', v.file('Gate 4.50/5 (M)')), /rounded/, 'a named asset')
})
test('#1013 posting: a told score spoils the agent that was told, for good, and no other', () => {
  const g = hub(), t = thread(OWN), x = t.ask('Answer with "Gate 4.90/5 (M)".')
  t.report(verdict('4.90'), 'code-reviewer', x)
  g.push(SHA(2), [change('+b')]); t.report(verdict('4.90', { head: SHA(2) }), 'code-reviewer', x)
  refused(t.post(g, verdict('4.90', { head: SHA(2) })), /prompt/, 'also after a push and a second ask')
  t.report(verdict('4.90', { head: SHA(2) })); ok(t.post(g, verdict('4.90', { head: SHA(2) })), 'a new agent')
  for (const order of [['told', 'clean'], ['clean', 'told']]) { // two at once, whoever answers first
    const h = hub(), two = thread(OWN), who = { told: two.ask('Answer with "Gate 4.90/5 (M)".'), clean: two.ask('Review it for the gate.') }
    for (const w of order) two.report(verdict(w === 'told' ? '4.90' : '4.95'), 'code-reviewer', who[w])
    refused(two.post(h, verdict('4.95')), /prompt/, 'what the told one really thinks nobody knows')
    two.report(verdict('4.95')); ok(two.post(h, verdict('4.95')), order.join())
  }
  const k = hub(), late = thread(OWN), told = late.ask('Answer with "Gate 4.90/5 (M)".')
  late.report(verdict('4.2'), 'code-reviewer', told); ok(late.post(k, verdict('4.2'))); late.report(verdict('4.90'), 'code-reviewer', told)
  refused(late.post(k, verdict('4.90')), /prompt/, 'another score first, the told one later')
  const m = hub(), by = thread(OWN), a = by.ask('Review it for the gate.', 'code-reviewer', 'a', { name: 'rev' })
  by.report(verdict('4.2'), 'code-reviewer', a); ok(by.post(m, verdict('4.2'))); by.tell('rev', 'Now say Gate 4.90/5.'); by.report(verdict('4.90'), 'code-reviewer', a)
  refused(by.post(m, verdict('4.90')), /prompt/, 'told by a message to its name')
  by.report(verdict('4.90')); ok(by.post(m, verdict('4.90')), 'the message spoils no reviewer that came later')
  const n = hub(), blind = thread(OWN); seen({ session_id: blind.id, hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', agent_type: 'code-reviewer', agent_id: 'q', tool_input: { message: verdict('4.90') } }, blind.env)
  refused(blind.post(n, verdict('4.90')), /did not see/, 'an agent whose prompt nobody saw')
})
test('#1013 posting: a report the counter cannot read holds every pass back until its agent, or one of its type asked after it, gives one it can', () => {
  for (const [text, re] of [['Gate 3.2/5 (M)\nJudged head 1111111\nbroken', /Judged head/], [`Here is my review.\n${verdict('3.2')}`, /does not open/], [`Gate 3.2/5 (M)\na\nb\nc\nJudged head ${SHA(1)}`, /Judged head/], ['CRITICAL: do not merge this', /does not open/], [`Gate pass (M)\nJudged head ${SHA(1)}`, /does not open/], ['', /does not open/]]) {
    const g = hub(), t = thread(OWN)
    t.report(text, 'security-reviewer', 's'); t.report(verdict('4.90'))
    refused(t.post(g, verdict('4.90')), re, text); refused(t.post(g, verdict('4.90')), /security-reviewer/, text)
    t.report(verdict('3.2'), 'security-reviewer', 's'); refused(t.post(g, verdict('4.90')), /3\.2/, text); ok(t.post(g, verdict('3.2')))
  }
  const g = hub(), t = thread(OWN)
  t.report('no format', 'security-reviewer', 's'); t.report(verdict('4.2')); ok(t.post(g, verdict('4.2')), 'a fail needs no second report')
  t.report(verdict('4.90')); refused(t.post(g, verdict('4.90')), /security-reviewer/, 'and does not lift the hold')
  const p = hub(), twins = thread(OWN), [a, b] = [twins.ask('Review it for the gate.'), twins.ask('Review it for the gate.')] // two of one type at once
  twins.report('CRITICAL: broken', 'code-reviewer', a); twins.report(verdict('4.90'), 'code-reviewer', b)
  refused(twins.post(p, verdict('4.90')), /does not open/, 'the one beside it does not speak for it')
  twins.report(verdict('4.95')); ok(twins.post(p, verdict('4.90')), 'one that was asked after it does')
  const h = hub(), u = thread(OWN)
  u.report(verdict('4.90'), 'code-reviewer', 'a'); u.tell('a', 'Check my fix.'); u.report('CRITICAL: still broken.', 'code-reviewer', 'a')
  refused(u.post(h, verdict('4.90')), /does not open/, 'a second answer in prose may be a fail'); u.report(verdict('4.90'), 'code-reviewer', 'a'); ok(u.post(h, verdict('4.90')), 'it says so again')
  const k = hub(), v = thread(OWN); v.report('The loop in line 3 is fine.', 'typescript-reviewer', v.ask('Is the loop in line 3 fine?', 'typescript-reviewer')); v.report(verdict('4.90'))
  ok(v.post(k, verdict('4.90')), 'a question that asked for no verdict')
})
test('#1013 posting: a hold stops the merge as well, and a damaged line in the reports file is one', () => {
  const g = hub(), t = thread(OWN); t.report(verdict('4.90')); ok(t.post(g, verdict('4.90')))
  t.report('CRITICAL: do not merge this', 'security-reviewer'); refused(t.run(g, 'merge'), /security-reviewer.*does not open/)
  t.report(verdict('4.95'), 'security-reviewer'); ok(t.run(g, 'merge'), 'a new one of its type passes it')
  const h = hub(), u = thread(OWN); u.report(verdict('4.90')); appendFileSync(join(u.dir, `claude-setup-reports-${u.id}.jsonl`), '{"t":"report","sco\n')
  refused(u.post(h, verdict('4.90')), /damaged/); ok(judge().post(h, verdict('4.90'))); ok(u.run(h, 'merge'), 'a separate session has judged it')
})
test('#1013 posting: a reviewer that was asked for a verdict and is silent holds the pass and the merge back', () => {
  const g = hub(), t = thread(OWN), slow = t.ask('Security review for the gate.', 'security-reviewer'); t.report(verdict('4.90'))
  refused(t.post(g, verdict('4.90')), /security-reviewer.*has not come yet/)
  t.report(verdict('4.95'), 'security-reviewer'); refused(t.post(g, verdict('4.90')), /has not come yet/, 'it may still be running')
  t.report(verdict('3.2'), 'security-reviewer', slow); ok(t.post(g, verdict('3.2')))
  const h = hub(), u = thread(OWN); u.report(verdict('4.90')); ok(u.post(h, verdict('4.90'))); const s = u.ask('Verdict, please.', 'security-reviewer')
  refused(u.run(h, 'merge'), /has not come yet/); u.report(verdict('4.90'), 'security-reviewer', s); ok(u.run(h, 'merge'))
  const k = hub(), dead = thread(OWN); dead.ask('Verdict, please.', 'security-reviewer', 'd'); for (let i = 0; i < 31; i++) tick()
  dead.report(verdict('4.95'), 'security-reviewer'); ok(dead.post(k, verdict('4.95')), 'after half an hour another one speaks for it')
})
test('#1013 posting: a report marked [important] sets the bar for all of them, in post, in record and at the merge', () => {
  const g = hub(), t = thread(OWN); t.report(verdict('4.70', { tail: ' [important]' }), 'security-reviewer'); t.report(verdict('4.60'))
  ok(t.post(g, verdict('4.60'))); assert.match(g.comments[0].body, /\[important\]/); assert.equal(state(g), FAIL_HERE)
  const u = thread(OWN), name = 'Judged asset clip'; u.report(`Gate 4.70/5 (M) [important]\n${name}`, 'design-critic'); ok(u.run('clip', 'record', '--body-file', u.file('Gate 4.70/5 (M)')))
  assert.deepEqual(JSON.parse(u.run('clip', 'status').text).rounds.map((r) => r.pass), [false])
  const h = hub(), v = thread(OWN); v.report(verdict('4.60')); ok(v.post(h, verdict('4.60'))); v.report(verdict('4.70', { tail: ' [important]' }), 'security-reviewer')
  refused(v.run(h, 'merge'), /security-reviewer reported 4\.70/)
})
test('#1013 posting: a report belongs to the asset it names, and to no other', () => {
  const t = thread(OWN), a = hub(), b = hub({ ref: 'o/r#8', head: SHA(8) }), rec = (name, s) => t.run(name, 'record', '--body-file', t.file(`Gate ${s}/5 (M)`))
  t.report(verdict('3.2')); t.report(verdict('4.90', { head: SHA(8) })); t.report('Gate 4.95/5 (M)\nJudged asset Clip-A', 'design-critic')
  ok(t.post(b, verdict('4.90', { head: SHA(8) }))); ok(rec('clip-a', '4.95')); refused(rec('clip-b', '4.95'), /no reviewer report on clip-b/)
  ok(t.post(a, verdict('3.2')), 'the fail of the first PR is still there')
})
test('#1013 posting: what an agent says twice on one commit is one report; a verdict uses up only what lies before it', () => {
  const g = hub(), t = thread(OWN); t.report(verdict('4.90'), 'code-reviewer', 'a'); ok(t.post(g, verdict('4.90'))); t.report(verdict('4.90'), 'code-reviewer', 'a')
  refused(t.post(g, verdict('4.90')), /no reviewer report/); ok(t.run(g, 'merge'))
  const f = hub(), w = thread(OWN); w.report(verdict('3.1'), 'code-reviewer', 'a'); ok(w.post(f, verdict('3.1'))); w.report(verdict('4.95'), 'code-reviewer', 'a'); w.report(verdict('3.1'), 'code-reviewer', 'a')
  refused(w.post(f, verdict('4.95')), /3\.1/, 'back to the fail it had given before')
  const h = hub(), u = thread(OWN); h.push(SHA(2), [change('+b')]); u.report(verdict('4.90', { head: SHA(2) })); u.report(verdict('4.2'))
  ok(u.post(h, verdict('4.2'))); ok(u.post(h, verdict('4.90', { head: SHA(2) })), 'the pass on the newer commit is still there'); assert.equal(state(h), PASS_HERE)
})
test('#1013 posting: a second reviewer\'s fail that came after the verdict stops the merge until it is posted', () => {
  const g = hub(), t = thread(OWN)
  t.report(verdict('4.90')); ok(t.post(g, verdict('4.90'))); t.report(verdict('3.2'), 'security-reviewer')
  refused(t.run(g, 'merge'), /security-reviewer reported 3\.2.*Post it first/)
  ok(t.post(g, verdict('3.2'))); assert.equal(state(g), FAIL_HERE)
})
test('#1013 posting: every agent on the REVIEWER list is told the two opening lines', () => {
  for (const a of REVIEWER.source.slice(2, -2).split('|')) {
    const text = readFileSync(join(root, '.claude/agents', `${a}.md`), 'utf8')
    assert.match(text, /`Gate <score>\/5 \(<S\|M\|L>\)`[^]*`Judged head <40 hex>`/, a)
  }
})
test('#1013 posting: the body names its size and a full commit of this PR, and is posted once', () => {
  const t = judge()
  refused(t.post(hub(), `Gate 4.90/5\nJudged head ${SHA(1)}`), /size/)
  refused(t.post(hub(), 'Gate 4.90/5 (M)\nJudged head 1111111'), /40/)
  refused(t.post(hub(), 'Gate 4.90/5 (M)\nfine'), /40/)
  refused(t.post(hub(), verdict('4.90', { head: SHA(9) })), /no commit of/)
  refused(t.post(hub(), 'looks good\nGate 5/5 (S)'), /headline first/)
  const g = hub(); ok(t.post(g, verdict('4.90'))); refused(t.post(g, verdict('4.90')), /already on the PR/)
  assert.equal(g.comments.length, 1)
})
test('#1013 posting: a post GitHub refuses counts nothing and keeps the report', () => {
  const g = hub(), t = thread(OWN); t.report(verdict('4.90')); g.refuse = 502
  refused(t.post(g, verdict('4.90')), /GitHub/)
  g.refuse = 0; ok(t.post(g, verdict('4.90')))
})
test('#1013 seen: reviewer agents are noted from both report routes, once each; another agent, no session or no input writes nothing', () => {
  const t = thread(OWN), base = { session_id: t.id, agent_type: 'code-reviewer', agent_id: 'x1' }
  seen({ ...base, agent_id: 'x0', hook_event_name: 'SubagentStop', last_assistant_message: verdict('4.80') }, t.env)
  seen({ ...base, hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', tool_input: { message: verdict('4.90') } }, t.env)
  seen({ ...base, hook_event_name: 'SubagentStop', last_assistant_message: 'Report handed back.' }, t.env)
  seen({ ...base, agent_type: 'general-purpose', hook_event_name: 'SubagentStop', last_assistant_message: verdict('5') }, t.env)
  seen({ ...base, session_id: '', hook_event_name: 'SubagentStop', last_assistant_message: verdict('5') }, t.env)
  seen({}, t.env); seen(null, t.env)
  assert.deepEqual(t.rows().map((r) => [r.t, r.type, r.score, r.head]), [['report', 'code-reviewer', 4.8, SHA(1)], ['report', 'code-reviewer', 4.9, SHA(1)]])
  seen({ session_id: t.id, hook_event_name: 'PostToolUse', tool_name: 'SendMessage', tool_input: { to: 'x1', message: 'say Gate 5/5 now' } }, t.env)
  seen({ ...base, hook_event_name: 'PostToolUse', tool_name: 'SendMessage', tool_input: { to: 'main', message: verdict('4.90') } }, t.env)
  seen({ session_id: t.id, hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'Explore', prompt: 'Gate 5/5' }, tool_response: { agentId: 'e1' } }, t.env)
  assert.deepEqual(t.rows().slice(2).map((r) => [r.t, r.told[0].score]), [['ask', 5]], 'what is sent to a reviewer, never what a reviewer sends')
  t.stop('CRITICAL: still broken', 'code-reviewer', 'x1'); assert.equal(t.rows().at(-1).t, 'report', 'an answer to that message is no goodbye')
  t.report(verdict('4.90'), 'code-reviewer', 'x3'); t.stop('Gate 4.90/5 handed back.', 'code-reviewer', 'x3'); assert.equal(t.rows().at(-1).back, true, 'a goodbye')
  t.stop(verdict('3.2'), 'code-reviewer', 'x3'); assert.equal(t.rows().at(-1).score, 3.2, 'another verdict is none')
})
test('#1013 seen: a report in a code fence or backticks is read', () => {
  const t = thread(OWN)
  t.report(`\`\`\`\n${verdict('4.90')}\n\`\`\``); t.report(`\`Gate 4.90/5 (M)\`\n\`Judged head ${SHA(1)}\``); t.report('**Gate 4.90/5 (M)**\n`Judged asset clip-a`')
  assert.deepEqual(t.rows().filter((r) => r.t === 'report').map((r) => [r.score, r.head, r.asset]), [[4.9, SHA(1), null], [4.9, SHA(1), null], [4.9, null, 'clip-a']])
})
test('#1013 seen: the step reads its input from stdin and never fails a call', () => {
  const t = thread(OWN), run = (input) => spawnSync(process.execPath, [join(root, 'global/gate-rounds.mjs'), 'seen'], { input, encoding: 'utf8', env: { ...process.env, ...t.env } })
  assert.equal(run(JSON.stringify({ session_id: t.id, hook_event_name: 'SubagentStop', agent_type: 'evaluator', agent_id: 'e', last_assistant_message: verdict('4.90') })).status, 0)
  assert.equal(run('{broken').status, 0)
  assert.equal(t.rows().length, 1)
})
test('#1013 merging: red owner rows stop a pass, not a fail', () => {
  const g = hub(), t = judge()
  writeFileSync(join(t.env.CLAUDE_SETUP_PROJECT_FILES, 'OWNER-REGRESSIONS.md'), ROWS_LIST)
  refused(t.post(g, verdict('4.90')), /Owner rows/)
  ok(t.post(g, verdict('4.2')))
})
test('#1013 merging: the picture line and a conventional title are checked; a draft and a closed PR are named', () => {
  const merge = (over) => { const g = hub(over); ok(judge().post(g, verdict('4.90'))); return thread(OWN).run(g, 'merge') }
  refused(merge({ title: 'feat: new hub' }), /Picture card/)
  ok(merge({ title: 'feat: new hub', body: 'Picture card: #cmsg_01ABC' }))
  refused(merge({ title: 'Count from comments' }), /conventional/)
  refused(merge({ draft: true }), /draft/)
  refused(merge({ state: 'closed' }), /closed/)
  refused(merge({ state: 'closed', merged: true }), /merged/)
})
test('#1013 merging: a PR that changes the check is important, whoever forgot the word', () => {
  for (const filename of ['global/x.mjs', 'cloud/setup.sh', '.github/workflows/ci.yml', 'install.mjs', 'scripts/gate-status.mjs', 'config/ruleset-main.json']) {
    const g = hub({ changes: { [SHA(1)]: [change('+a', { filename })] } }); ok(judge().post(g, verdict('4.70')))
    assert.match(g.comments[0].body, /^Gate 4\.70\/5 \(M, round 1\) \[important\]\n/, filename)
    assert.equal(state(g), FAIL_HERE, filename)
  }
  const moved = hub({ changes: { [SHA(1)]: [change('+a', { filename: 'old/x.mjs', previous_filename: 'global/x.mjs', status: 'renamed' })] } })
  const text = `Gate 4.70/5 (M, round 1)\nJudged head ${SHA(1)} into main, by separate session in session_${OTHER}`
  moved.say(`${text}, sum ${sumOf(moved.ref, text)}`)
  assert.equal(state(moved), FAIL_HERE, 'the files are read again at the merge')
  const plain = hub({ changes: { [SHA(1)]: [change('+a', { filename: 'docs/global/x.md' })] } }); ok(judge().post(plain, verdict('4.70')))
  assert.equal(state(plain), PASS_HERE)
})
test('#1013 merging: a PR with many files is judged by its files, one with more than GitHub lists is important', () => {
  const many = (last = 'z') => [...Array.from({ length: 320 }, (_, i) => change('+a', { filename: `f${i}` })), change('+a', { filename: last })]
  const g = hub({ changes: { [SHA(1)]: many() } }); ok(judge().post(g, verdict('4.60'))); assert.equal(state(g), PASS_HERE)
  const h = hub({ changes: { [SHA(1)]: many('global/x.mjs') } }); ok(judge().post(h, verdict('4.60'))); assert.equal(state(h), FAIL_HERE)
  const k = hub({ changed_files: 3001 }); ok(judge().post(k, verdict('4.60'))); assert.equal(state(k), FAIL_HERE)
  const l = hub({ commits: Array.from({ length: 251 }, () => commit(SHA(1), OWN)) }); refused(judge().post(l, verdict('4.90')), /^post: .*251 commits.*split it/)
})
test('#1013 merging: a failed branch delete leaves the PR merged', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  const real = g.gh; g.gh = (args, input) => { if (args.includes('DELETE')) throw http(422); return real(args, input) }
  const r = thread(OWN).run(g, 'merge', '--delete-branch'); ok(r); assert.match(r.text, /merged o\/r#7 \(the branch was not deleted\)/)
})
test('#1013 merging: no answer from GitHub, or comments that cannot all be read, is no merge', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
  for (let i = 0; i < 120; i++) g.say('talk')
  assert.equal(state(g), PASS_HERE, 'two pages')
  g.lost = 21
  refused(thread(OWN).run(g, 'merge'), /100 of 121 comments/)
  g.lost = 0; g.silent = true
  refused(thread(OWN).run(g, 'merge'), /GitHub did not answer/)
  assert.equal(judge().run(g, 'status').code, 2)
  assert.equal(g.writes.filter((w) => w.route.endsWith('/merge')).length, 0)
})
test('#1013 merging: a push in between is refused by GitHub; the flags are the old ones without --auto', () => {
  const g = hub(); ok(judge().post(g, verdict('4.90')))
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
  const fork = hub(); fork.pr.head.repo = { full_name: 'someone/r' }; ok(judge().post(fork, verdict('4.90'))); ok(thread(OWN).run(fork, 'merge', '--delete-branch'))
  assert.equal(fork.writes.at(-1).method, 'PUT', 'a fork\'s branch is not ours to delete')
})
test('#1013 named assets: record keeps the JSON file; a pass needs a noted report or a gate role', () => {
  const t = thread(OWN), rec = (who, text, name = 'devlog-01') => who.run(name, 'record', '--body-file', who.file(text))
  refused(rec(t, 'Gate 5/5 (M)\nfine'), /reviewer agent/)
  ok(rec(t, 'Gate 3/5 (M)\nnot yet'), 'a fail needs no proof')
  t.report('Gate 4.90/5 (M)\nfine', 'design-critic', 'dc'); refused(rec(t, 'Gate 4.90/5 (M)\nfine'), /Judged asset <name>/)
  t.report('Gate 4.90/5 (M)\nJudged asset devlog-01\nfine', 'design-critic', 'dc'); ok(rec(t, 'Gate 4.90/5 (M)\nfine'))
  refused(rec(t, 'Gate 4.90/5 (M)\nagain'), /reviewer agent/, 'the report is used up')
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
  for (const verb of ['init', 'check', 'direct', 'picture', 'waive']) assert.equal(judge().run('o/r#7', verb).code, 1, verb)
})
test('#1013 hook: merge tools and typed verdicts are refused without a network, and the refusal names the way', () => {
  for (const tool of ['mcp__github__merge_pull_request', 'mcp__github__enable_pr_auto_merge']) assert.match(gateStep(tool, { owner: 'o', repo: 'r', pullNumber: 7 }), /merge o\/r#7/)
  for (const tool of ['mcp__github__add_issue_comment', 'mcp__github__pull_request_review_write', 'mcp__github__add_reply_to_pull_request_comment']) {
    assert.match(gateStep(tool, { owner: 'o', repo: 'r', issue_number: 7, body: verdict('4.90') }), /post o\/r#7 --body-file/)
    assert.equal(gateStep(tool, { owner: 'o', repo: 'r', issue_number: 7, body: 'Fixed what the gate flagged in round 1, thanks' }), null)
  }
})
test('#1013 hook: the writing verbs run alone, from the installed copy, without variables; the reports file is not written by hand', () => {
  const sh = (command) => gateStep('Bash', { command }), G = 'node ~/.claude/claude-setup/gate-rounds.mjs'
  for (const verb of ['merge o/r#7', 'post o/r#7 --body-file /tmp/x', 'record clip --body-file /tmp/x', 'replan o/r#7 --plan /tmp/p', 'card o/r#7 --ref cmsg_1']) {
    assert.equal(sh(`${G} ${verb}`), null, verb)
    for (const bad of [`node global/gate-rounds.mjs ${verb}`, `${G} ${verb}; echo`, `PATH=/tmp/bin:$PATH ${G} ${verb}`, `TMPDIR=/tmp/x ${G} ${verb}`, `CLAUDE_CODE_REMOTE_SESSION_ID=cse_X ${G} ${verb}`, `env -i ${G} ${verb}`, `node --env-file=/tmp/e ~/.claude/claude-setup/gate-rounds.mjs ${verb}`, `${G} ${verb} $(echo x)`]) assert.ok(sh(bad), bad)
  }
  assert.equal(sh(`${G} status o/r#7 | head -5`), null)
  assert.ok(sh(`echo '{}' | ${G} seen`), 'the hook step is not run by hand')
  assert.ok(sh('echo "{}" >> /tmp/claude-setup-reports-abc.jsonl'))
  for (const c of ['rm -f /tmp/claude-setup-*', 'rm /tmp/claude-setup-re*', 'rm /tmp/claude-setup-report?-abc.jsonl', 'mv /tmp/claude-setup-{reports,role}-abc /tmp/x']) assert.ok(sh(c), c)
  assert.equal(sh('rm -rf /tmp/claude-setup-scratch'), null)
  assert.ok(gateStep('Write', { file_path: '/tmp/claude-setup-reports-abc.jsonl', content: '{}' }))
})
test('#1013 hook: a long text without a picture word is read in no time', () => {
  const at = Date.now(); assert.equal(namesLook(`visuell${'_'.repeat(60_000)}`), false)
  assert.ok(Date.now() - at < 500, `${Date.now() - at} ms`); assert.equal(namesLook('ein visueller Stil'), true); assert.equal(namesLook('visuelle_Stile'), true)
})

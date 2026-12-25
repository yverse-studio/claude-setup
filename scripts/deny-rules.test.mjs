// #1032: the simple bans are deny rules, not hook code. One row per rule: the rule, calls it must stop, near misses that no deny rule may stop.
// Each row is one command: Claude Code splits a compound line before it matches (with a pipe it also matches the whole line).
// What a rule stops live, and what slips past, stands in docs/permissions.md; the table per place in issue #1032.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { HOME, matches } from './fixtures/deny-match.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const deny = (file) => JSON.parse(readFileSync(join(root, file), 'utf8')).permissions.deny

const PR = 'repos/o/r/pulls/5', SETUP = `${HOME}/.claude/claude-setup`, TMP = '/tmp', LEDGER = '/mnt/project-files/gate'
const on = (tool, calls) => calls.map((c) => [tool, c])
const bash = (pattern, stops, passes = []) => [[`Bash(${pattern})`, on('Bash', stops), on('Bash', passes)]]
const powershell = (pattern, stops, passes = []) => [[`PowerShell(${pattern})`, on('PowerShell', stops), on('PowerShell', passes)]]
const shell = (...row) => [...bash(...row), ...powershell(...row)]
const files = (kind, pattern, stops, passes = []) => {
  const tools = kind === 'Read' ? ['Read'] : ['Edit', 'Write']
  return [[`${kind}(${pattern})`, tools.flatMap((t) => on(t, stops)), tools.flatMap((t) => on(t, passes))]]
}
const tool = (name, stops, passes = []) => [[name, stops.map((t) => [t]), passes.map((t) => [t])]]
const route = (cmd, url = `https://api.github.com/${PR}`) => [`${cmd} *pulls/*/merge*`, [`${cmd} -X PUT ${url}/merge`, `${cmd} ${url}/merge`], [`${cmd} ${url}`, `${cmd} ${url}/commits`]]
// The file names of the older `.env` rules; `**/` reaches only below the start folder, `//**/` the whole disk.
const secret = (kind, name, file = name) => files(kind, `//**/${name}`, [`/work/other/${file}`, `${HOME}/deep/er/${file}`, `/${file}`], [`/work/other/${file}.example`, `/work/other/x${file}`])

const RULES = [
  // A merge goes through the counter (gate.md, Rounds); its own gh call is a child process, which no rule sees.
  ...shell('gh pr merge*', ['gh pr merge', 'gh pr merge 5 --squash'], ['gh pr view 5 --json mergeable', 'gh pr list --search merge', `node ${SETUP}/gate-rounds.mjs merge o/r#5 --squash`]),
  ...shell('gh api *pulls/*/merge*', [`gh api -X PUT ${PR}/merge -f merge_method=squash`, `gh api ${PR}/merge`],
    [`gh api ${PR}`, `gh api ${PR} --jq '.mergeable, .merge_commit_sha'`, `gh api ${PR}/files`, `gh api -X PUT ${PR}/update-branch`, `gh api -X POST ${PR}/ccr/ready_for_review`, 'gh api repos/o/r/branches/main']),
  ...shell('gh api *ccr/auto_merge*', [`gh api -X PUT ${PR}/ccr/auto_merge -f merge_method=squash`], [`gh api ${PR}/ccr/review_threads`]),
  ...shell('gh api *repos/*/merges*', ['gh api -X POST repos/o/r/merges -f base=main -f head=x'], ['gh api repos/o/r/compare/main...x', 'gh api repos/o/r/commits']),
  ...shell('gh api graphql *ergePullRequest*', ["gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'"], ["gh api graphql -f query='{ viewer { login } }'"]),
  ...shell('gh api graphql *PullRequestAutoMerge*', ["gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'"]),
  ...['curl', 'wget', 'http', 'xh'].flatMap((c) => shell(...route(c))),
  ...['Invoke-RestMethod', 'Invoke-WebRequest', 'irm', 'iwr'].flatMap((c) => powershell(...route(c))), // no Bash rule: Bash has no such command
  ...tool('mcp__github__merge_pull_request', ['mcp__github__merge_pull_request'], ['mcp__github__create_pull_request', 'mcp__github__update_pull_request_branch']),
  ...tool('mcp__github__enable_pr_auto_merge', ['mcp__github__enable_pr_auto_merge']),

  // The installed guards and rule pages change by a claude-setup PR. Free: gate reports and scratch folders beside them, and the checkout itself.
  ...files('Edit', '~/.claude/claude-setup/*.mjs', [`${SETUP}/rule-guard.mjs`], [`${SETUP}/gate/pr-5/probe.mjs`, `${SETUP}/scratch/x.mjs`, '/work/repo/global/rule-guard.mjs']),
  ...files('Edit', '~/.claude/claude-setup/*.sh', [`${SETUP}/plugins-refresh.sh`], ['/work/repo/global/plugins-refresh.sh']),
  ...files('Edit', '~/.claude/claude-setup/*.json', [`${SETUP}/guards.json`], [`${SETUP}/gate/pr-5/numbers.json`, '/work/repo/global/guards.json']),
  ...files('Edit', '~/.claude/claude-setup/CLAUDE.md', [`${SETUP}/CLAUDE.md`], ['/work/repo/CLAUDE.md', `${SETUP}/gate/REPORT.md`]),
  ...files('Edit', '~/.claude/claude-setup/git-hooks/**', [`${SETUP}/git-hooks/pre-push`], ['/work/repo/global/git-hooks/pre-push']),
  ...files('Edit', '~/.claude/claude-setup/docs/**', [`${SETUP}/docs/TEAMS.md`], ['/work/repo/docs/TEAMS.md']),
  ...files('Edit', '~/.claude/claude-setup/.claude/**', [`${SETUP}/.claude/skills/operator/gate.md`], ['/work/repo/.claude/skills/operator/gate.md']),
  ...files('Edit', '~/.claude/claude-setup/config/**', [`${SETUP}/config/persona.json`], ['/work/repo/config/persona.json']),
  ...files('Edit', '~/.claude/plugins/**', [`${HOME}/.claude/plugins/installed_plugins.json`, `${HOME}/.claude/plugins/cache/x/hooks/hooks.json`], ['/work/repo/mods/team/plugin.json', `${HOME}/.claude/agents/x.md`]),

  // Files that only our own programs write: the session's role, start and model marks, and the verdicts of assets.
  ...files('Edit', '//**/claude-setup-role-*', [`${TMP}/claude-setup-role-abc`, '/c/Users/x/AppData/Local/Temp/claude-setup-role-abc'], [`${TMP}/role.txt`]),
  ...files('Edit', '//**/claude-setup-start-*', [`${TMP}/claude-setup-start-abc`, `${TMP}/claude-setup-start-record-abc`], ['/work/repo/global/start.mjs']),
  ...files('Edit', '//**/claude-setup-model-*', [`${TMP}/claude-setup-model-abc`], [`${TMP}/claude-setup-notes.md`]),
  ...files('Edit', '//mnt/project-files/gate/*.json', [`${LEDGER}/o_r_5.json`], [`${LEDGER}/pr-5/numbers.json`, `${LEDGER}/pr-5/REPORT.md`, '/mnt/project-files/plans/x.json']),
  ...files('Edit', '~/.claude/claude-setup/gate/*.json', [`${SETUP}/gate/o_r_5.json`], [`${SETUP}/gate/pr-5/REPORT.md`]),

  // `find` over a drive or the home folder hangs on Windows and walks the shared project folder in the cloud. The rows start from the find-hang cases of guards.test.mjs.
  ...bash('find / *', ['find /', 'find / -name x', 'find / -name "*.blend" -type f', 'find / -maxdepth 1'],
    ['find ./src -name x', 'find src -name x', 'find . -name x', 'find ./a -newer / -name x', 'find /work/repo -name x', 'find "$PWD/src" -type f', 'grep -rn "find /" docs', 'echo find /', 'which find', 'node scripts/find-owner.mjs /']),
  ...bash('find /c *', ['find /c', 'find /c -name x'], ['find /config -name x']),
  ...bash('find /c/ *', ['find /c/', 'find /c/ -name x'], ['find /c/Studio/repos -name x', 'find /c/Studio/repos/claude-setup -name x']), // path-lint: fixture
  ...bash('find /mnt/c *', ['find /mnt/c -name x'], ['find /mnt/project-files/plans -name x', 'find /mnt/c/Studio/repos -name x']), // path-lint: fixture
  ...bash('find C:/ *', ['find C:/ -name x'], ['find C:/Studio/_claude -maxdepth 2']), // path-lint: fixture
  ...bash('find ~ *', ['find ~', 'find ~ -name x'], ['find ~/repos -name x']),
  ...bash('find ~/ *', ['find ~/', 'find ~/ -name x'], ['find ~/repos/x -name y']),
  // Claude Code drops the quotes and also matches $HOME as the real folder. Where that folder lies in the start folder or an added one, only the real name matches; /root is the cloud's.
  ...bash('find $HOME *', ['find $HOME -name x'], ['find $HOME/repos -name x', 'find "$HOME/repos" -name x']),
  ...bash('find /root *', ['find /root -name x'], ['find /root/repos -name x']),

  // A skill idea becomes a PR through new-skill, never a saved card.
  ...tool('propose_skills', ['propose_skills'], ['propose_skills_later', 'Skill']),
  ...tool('mcp__*propose_skills', ['mcp__hearthbot__propose_skills', 'mcp__x__propose_skills'], ['mcp__hearthbot__post_message']),

  ...['.env', '.env.local', '.env.development', '.env.staging', '.env.production', '.dev.vars'].flatMap((n) => [...secret('Read', n), ...secret('Edit', n)]),
  ...secret('Read', '.env.*.local', '.env.test.local'),

  // Test only, leaves with #1016: the hook answers before a rule on the real paths, these names show what a rule of that shape stops.
  ...shell('gh api *deny-probe*', ['gh api repos/o/r/deny-probe'], ['gh api repos/o/r']),
  ...files('Edit', '~/.claude/deny-probe/**', [`${HOME}/.claude/deny-probe/a.txt`, `${HOME}/.claude/deny-probe/b/c.txt`], [`${HOME}/deny-probe/a.txt`]),
]
const say = ([t, value]) => `${t} ${value ?? ''}`.trim()

for (const file of ['global/settings.json', '.claude/settings.json']) {
  test(`${file} holds every rule of the table`, () => {
    const have = deny(file)
    assert.deepEqual([...new Set(RULES.map(([rule]) => rule))].filter((r) => !have.includes(r)), [])
  })
}

test('each rule stops its own calls', () => {
  for (const [rule, stops] of RULES) for (const call of stops) assert.ok(matches(rule, ...call), `${rule} must stop: ${say(call)}`)
})

test('no deny rule stops a near miss', () => {
  const all = [...new Set([...deny('global/settings.json'), ...RULES.map(([rule]) => rule)])]
  for (const [, , passes] of RULES) for (const call of passes) assert.deepEqual(all.filter((r) => matches(r, ...call)), [], `must pass: ${say(call)}`)
})

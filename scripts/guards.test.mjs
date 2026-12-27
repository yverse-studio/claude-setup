// The hard guards: deny rules for the "never" lines, hook hygiene, and the lint that keeps
// never/always rules honest. Run: node --test scripts/guards.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, statSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sweepGuardLogs } from './guardlog-sweep.mjs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { studioPath } from './paths.mjs'
import { GUARD_FILES, TEMPLATE_HASHES, guardSetManifest, setHash } from '../global/team-guard.mjs'

// #922: refresh installs the guards only with a guards.json whose hashes they match; the fake curl serves this manifest (contentFor: what it writes for each guard).
const setManifest = (bin, contentFor) => writeFileSync(join(bin, 'manifest.json'), JSON.stringify(Object.fromEntries(GUARD_FILES.map((f) => [f, setHash(contentFor(f))]))))
const privateTmp = sweepGuardLogs()

const root = join(fileURLToPath(import.meta.url), '..', '..')
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'))

// Claude Code's Bash rule matching, reduced to what these rules use: "cmd:*" is a prefix, "*" is any text.
const matches = (rule, command) => {
  const body = rule.match(/^Bash\((.*)\)$/)?.[1]
  if (body === undefined) return false
  if (body.endsWith(':*')) return command.startsWith(body.slice(0, -2))
  if (body.endsWith(' *') && command === body.slice(0, -2)) return true // a trailing " *" also matches the bare command
  return new RegExp(`^${body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(command)
}
const denied = (command, deny) => deny.some((r) => matches(r, command))

for (const file of ['global/settings.json', '.claude/settings.json']) {
  test(`${file} denies the never lines`, () => {
    const deny = read(file).permissions.deny
    for (const c of [
      'wrangler login', 'npx wrangler login', 'npx wrangler login --browser', 'wrangler logout', 'npx wrangler logout',
      'git push --force origin main', 'git push -f origin main', 'git push origin main --force', 'git push --force-with-lease origin main',
      'git push origin +main', 'git push -u --force origin HEAD:main', 'git push origin --delete main', 'git push origin :main', 'git push --mirror',
      'git -C /repo push --force origin main', 'git -c x=y push -f origin main', 'git push -fu origin main', 'git push --force origin master',
      // main changes only through a gated merge, and deploys only through Workers Builds (docs/permissions.md)
      'git push origin main', 'git push -u origin HEAD:main', 'git -C /repo push upstream main', 'git -C /repo push origin refs/heads/main', 'git -C /repo push origin +main', 'git -C /repo push origin --delete main',
      'gh workflow run delete-project --ref claude/x -f name=yland -f confirm=yland', 'gh workflow run delete-project -r x -f name=y', 'gh workflow run delete-project -rclaude/x -f name=yland -f confirm=yland', 'gh workflow run delete-project --ref=x -f name=y', 'wrangler deploy', 'npx wrangler deploy', 'npm run deploy',
    ]) assert.ok(denied(c, deny), `${c} must be denied`)
    for (const c of [
      'git push -u origin claude/project-thread-vxq6m9', 'git push --force origin claude/feature',
      'wrangler whoami', 'npm run deploy:preview',
      'git -C /repo push -u origin fix/domain-cleanup', 'git push -u origin claude/fix-main-menu', 'git -C /repo push origin claude/fix-main-menu', 'git push -u origin fix/domain-cleanup', 'git push -u origin claude/fix-thing',
    ]) assert.ok(!denied(c, deny), `${c} must not be denied by these rules`)
  })
}

// An allow rule is decided before the autoMode classifier: no ask-first command may match one
// (gate round 1, PR 302: `gh workflow *` let delete-project run unasked).
test('no ask-first command is allowed', () => {
  const { allow, ask } = read('global/settings.json').permissions
  for (const c of [
    'gh repo delete yverse-studio/x', 'wrangler delete --name yland', 'wrangler secret put KEY', 'npx wrangler d1 delete db', 'npm publish',
  ]) {
    assert.ok(!allow.some((r) => matches(r, c)), `${c} must match no allow rule`)
    assert.ok(ask.some((r) => matches(r, c)), `${c} must match an ask rule`)
  }
  for (const t of ['mcp__github__actions_run_trigger', 'mcp__github__create_repository']) assert.ok(!allow.includes(t), `${t} must not be allowed`)
  // Test projects come and go unasked (yskills 2026-10-26); delete-project itself refuses live ones (PROTECTED).
  for (const c of ['gh workflow run new-project -f name=x', 'gh workflow run delete-project -f name=x -f confirm=x -f dry_run=false', 'gh issue delete 5', 'gh run delete 9']) {
    assert.ok(allow.some((r) => matches(r, c)), `${c} must be allowed`)
    assert.ok(!ask.some((r) => matches(r, c)), `${c} must not ask`)
  }
})

test('the two deny lists are the same', () => {
  assert.deepEqual(read('global/settings.json').permissions.deny, read('.claude/settings.json').permissions.deny)
})

// Install twice into a throwaway home: what lands in settings.json is what fires in every session.
// #880: the cloud registers its hooks through the setup-guards plugin: global/hooks/hooks.json (one entry per guard mode).
const pluginEntries = () => Object.entries(JSON.parse(readFileSync(join(root, 'global/hooks/hooks.json'), 'utf8')).hooks).flatMap(([event, list]) => list.flatMap((h) => h.hooks.map((x) => ({ event, matcher: h.matcher, ...x }))))
const pluginMatcher = (re) => { const e = pluginEntries().filter((x) => x.event === 'PreToolUse' && re.test(x.command)); assert.equal(e.length, 1, String(re)); return e[0].matcher }

function installedHooks() {
  const home = mkdtempSync(join(tmpdir(), 'guards-'))
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude') }
  try {
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [join(root, 'install.mjs'), '--skip-plugins', '--skip-hooks'], { env, encoding: 'utf8' })
      assert.equal(r.status, 0, r.stdout + r.stderr)
    }
    const settings = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
    return { home, env, settings }
  } catch (e) { rmSync(home, { recursive: true, force: true }); throw e }
}

// #946: one hook list, two homes (install.mjs for the laptop, global/hooks/hooks.json for the cloud plugin): same event, matcher,
// script, mode, timeout and fail-closed flag. Laptop only: live-hook.mjs (Studio frames). Cloud only: the two scripts the plugin runs from its root.
test('install.mjs writes the same guard hooks as hooks.json', () => {
  const { home, settings } = installedHooks()
  try {
    const key = (e) => `${e.event}|${e.matcher ?? ''}|${e.command.replace(/^\w+ "[^"]*[\\/]([\w.-]+)"/, '$1')}|${e.timeout}|${e.onFailure ?? ''}`
    const laptop = Object.entries(settings.hooks ?? {}).flatMap(([event, list]) => list.flatMap((h) => h.hooks.map((x) => ({ event, matcher: h.matcher, ...x }))))
      .filter((e) => !/live-hook\.mjs/.test(e.command)).map(key).sort()
    const cloud = pluginEntries().filter((e) => !/(plugins-refresh|permissions-sync)\.sh/.test(e.command)).map(key).sort()
    assert.deepEqual(laptop, cloud)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('installed hooks: narrow matchers, no double firing, fast, never blocking', () => {
  const { home, env, settings } = installedHooks()
  try {
    const entries = Object.entries(settings.hooks ?? {}).flatMap(([event, list]) => list.flatMap((h) => h.hooks.map((x) => ({ event, matcher: h.matcher, ...x }))))
    assert.ok(entries.length >= 2, 'the context guard and the live hook are installed')
    // Same command registered twice, or twice again after a second install, fires twice per event.
    const keys = entries.map((e) => `${e.event}|${e.matcher}|${e.command}`)
    assert.equal(new Set(keys).size, keys.length, `duplicate hook entries:\n${keys.join('\n')}`)
    for (const e of entries) {
      assert.ok(e.timeout > 0 && e.timeout <= (e.event === 'PreCompact' ? 10 : 5), `${e.command}: timeout must be 1 to 5 s (10 for PreCompact), is ${e.timeout}`)
      // Only the context guard has to see every tool call; anything else names the tools it wants.
      // UserPromptSubmit and Stop have no tool to match, so they carry no matcher.
      if ((e.matcher === '*' || !e.matcher) && !['UserPromptSubmit', 'Stop', 'PreCompact'].includes(e.event)) assert.ok(e.command.includes('context-guard.mjs'), `${e.command}: matcher must be narrow`)
    }
    // A hook that fails must not block the tool call: exit 0 and no block decision on empty, broken or odd input.
    for (const e of entries) {
      const script = e.command.match(/"([^"]+\.mjs)"/)?.[1]
      assert.ok(script, `${e.command}: not a node script of ours`)
      for (const input of ['', 'not json', '{}', '{"tool_name":"mcp__Blender__x","transcript_path":"/nope/x.jsonl","session_id":"t"}']) {
        const r = spawnSync(process.execPath, [script], { env, input, encoding: 'utf8', timeout: 5000 })
        assert.equal(r.status, 0, `${script} exit ${r.status} on ${JSON.stringify(input)}: ${r.stderr}`)
        assert.ok(!/"decision"\s*:\s*"block"/.test(r.stdout), `${script} must never block`)
      }
    }
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('check.mjs fails on an untagged never rule, a long description and an agent without maxTurns or effort', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const md = join(copy, 'CLAUDE.md')
    writeFileSync(md, `${readFileSync(md, 'utf8')}\n- Always do the untagged thing.\n`)
    const skill = join(copy, 'mods/setup-skills/skills/watch/SKILL.md')
    writeFileSync(skill, readFileSync(skill, 'utf8').replace(/^description: [^\r\n]*/m, `description: "Use when ${'x'.repeat(220)}"`))
    const agent = join(copy, '.claude/agents/evaluator.md')
    writeFileSync(agent, readFileSync(agent, 'utf8').replace(/^maxTurns: [^\r\n]*\r?\n/m, '').replace(/^effort: [^\r\n]*\r?\n/m, ''))
    const r = run()
    assert.equal(r.status, 1)
    for (const want of ['never/always rule without', 'description is', 'own agents need maxTurns', 'effort "" is not one of']) assert.ok(r.stderr.includes(want), `missing: ${want}\n${r.stderr}`)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('guard tests write to a private tmpdir, so a live session\'s guard log is never touched (#879)', () => {
  assert.equal(tmpdir(), privateTmp)
  const child = spawnSync(process.execPath, ['-e', "process.stdout.write(require('os').tmpdir())"], { encoding: 'utf8' })
  assert.equal(child.stdout, privateTmp, 'a spawned hook sees the same folder')
})

test('check.mjs fails when a skill is over 20,000 bytes (#879)', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const skill = join(copy, 'mods/setup-skills/skills/watch/SKILL.md')
    writeFileSync(skill, `${readFileSync(skill, 'utf8')}\n${'x'.repeat(20000)}\n`)
    const r = run()
    assert.equal(r.status, 1)
    assert.ok(/watch\/SKILL\.md: \d+ bytes, the cap is 20000/.test(r.stderr), r.stderr)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('check.mjs fails when a doc ties a handoff to a token count (handoff only at a trigger)', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const doc = join(copy, 'docs/pc-claude-user.md')
    writeFileSync(doc, readFileSync(doc, 'utf8') + '\nA thread should hand off at 350k and stop.\n')
    const r = spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.ok(r.stderr.includes('docs/pc-claude-user.md: banned phrase'), r.stderr)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('check.mjs fails when a role file drops the model-and-handoff link or the brief block loses its lines', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const role = join(copy, '.claude/skills/operator/roles/programmer.md')
    writeFileSync(role, readFileSync(role, 'utf8').replace(/^- \*\*Model and handoff:\*\*[^\n]*\n/m, ''))
    const briefs = join(copy, '.claude/skills/operator/briefs.md')
    writeFileSync(briefs, readFileSync(briefs, 'utf8').replaceAll('Handoff:', 'Hand-off:'))
    const r = run()
    assert.equal(r.status, 1)
    for (const want of ['roles/programmer.md: lacks the link', 'thread brief block lacks "Handoff:"']) assert.ok(r.stderr.includes(want), `missing: ${want}\n${r.stderr}`)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('check.mjs fails when a role file has no Load: part or names a skill claude-setup does not have (#615)', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const edit = (f, from, to) => { const p = join(copy, '.claude/skills/operator/roles', f); writeFileSync(p, readFileSync(p, 'utf8').replace(from, to)) }
    edit('researcher.md', 'Load: toolbox', 'Always: toolbox')
    edit('analytics.md', 'Load: market', 'Load: marketing-plan')
    edit('reviewer.md', 'Load: none.', 'Load: none. Uses `toolbox` too.')
    const r = run()
    assert.equal(r.status, 1)
    for (const want of ['roles/researcher.md: the Uses line lacks "Load:"', 'roles/analytics.md: Load names "marketing-plan"', 'roles/reviewer.md: the skill "toolbox" is named outside Load']) assert.ok(r.stderr.includes(want), `missing: ${want}\n${r.stderr}`)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

// Compact guard: PreCompact instructions only (S8: the state note file is gone).
const compactFile = join(root, 'global/compact-guard.mjs')
const runCompact = (input, env = {}) => spawnSync(process.execPath, [compactFile], { input, encoding: 'utf8', timeout: 10000, env: { ...process.env, ...env } })

test('compact guard: instructions on stdout, never fails', () => {
  const r = runCompact(JSON.stringify({ session_id: 'abcdef123456', trigger: 'auto' }))
  assert.equal(r.status, 0)
  for (const want of ['Role:', 'decision', 'verbatim']) assert.ok(r.stdout.includes(want), `missing ${want}: ${r.stdout}`)
  for (const input of ['', 'not json', '{}', '{"transcript_path":"/nope","cwd":"/nope"}']) assert.equal(runCompact(input).status, 0)
})

// Attempt guard: a round is a failed run of the same command; success resets; PROGRESS.md unblocks.
const guardFile = join(root, 'global/attempt-guard.mjs')
const runGuard = (mode, session, cwd, command) => spawnSync(process.execPath, [guardFile, mode], {
  input: JSON.stringify({ session_id: session, cwd, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', timeout: 5000,
})

test('attempt guard: reminder at 3, block at 5 until a diagnosis, hand-off at 8, success resets', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'attempt-'))
  const session = `t${Date.now()}`
  const cmd = 'npm test -- --seed 7'
  try {
    for (let i = 1; i <= 2; i++) { runGuard('fail', session, cwd, cmd); assert.equal(runGuard('pre', session, cwd, cmd).status, 0) }
    assert.match(runGuard('fail', session, cwd, cmd).stdout, /round 3/)
    runGuard('fail', session, cwd, cmd)
    assert.equal(runGuard('pre', session, cwd, cmd).status, 0, 'round 4 still runs')
    runGuard('fail', session, cwd, cmd)
    const blocked = runGuard('pre', session, cwd, cmd)
    assert.equal(blocked.status, 2)
    assert.match(blocked.stderr, /Diagnosis/)
    assert.equal(runGuard('pre', session, cwd, 'npm run other').status, 0, 'other commands are not blocked')
    writeFileSync(join(cwd, 'PROGRESS.md'), '## Diagnosis seed 7\nthe cause is X\n')
    assert.equal(runGuard('pre', session, cwd, cmd).status, 0, 'a fresh diagnosis unblocks')
    for (let i = 0; i < 3; i++) runGuard('fail', session, cwd, cmd)
    const stop = runGuard('pre', session, cwd, cmd)
    assert.equal(stop.status, 2)
    assert.match(stop.stderr, /Hand off/)
    runGuard('ok', session, cwd, cmd)
    assert.equal(runGuard('pre', session, cwd, cmd).status, 0, 'a success resets the count')
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test('attempt guard: read-only commands are no rounds, off switch works', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'attempt-'))
  try {
    for (let i = 0; i < 9; i++) runGuard('fail', 'ro', cwd, 'grep nothing file.txt')
    assert.equal(runGuard('pre', 'ro', cwd, 'grep nothing file.txt').status, 0)
    for (let i = 0; i < 9; i++) runGuard('fail', 'off', cwd, 'make build')
    const r = spawnSync(process.execPath, [guardFile, 'pre'], {
      input: JSON.stringify({ session_id: 'off', cwd, tool_name: 'Bash', tool_input: { command: 'make build' } }),
      env: { ...process.env, CLAUDE_SETUP_ATTEMPT_GUARD: 'off' }, encoding: 'utf8',
    })
    assert.equal(r.status, 0)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test('attempt guard: chained commands count by their non-read-only part, long commands do not collide', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'attempt-'))
  try {
    for (let i = 0; i < 5; i++) runGuard('fail', 'chain', cwd, `cd app && git add . && npm test -- --run ${i}`)
    assert.equal(runGuard('pre', 'chain', cwd, 'npm test -- --run 9').status, 2, 'the chain counts as npm test')
    const long = 'node -e "' + 'x'.repeat(150)
    for (let i = 0; i < 5; i++) runGuard('fail', 'long', cwd, `${long}a"`)
    assert.equal(runGuard('pre', 'long', cwd, `${long}b"`).status, 0, 'a different long command is a different command')
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test('check.mjs fails when a Kits row is removed or a Read-first link is dead', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const map = join(copy, 'docs/TEAMS.md')
    const original = readFileSync(map, 'utf8')
    writeFileSync(map, original.split('\n').filter((l) => !l.startsWith('| `video`')).join('\n'))
    const missingRow = run()
    assert.equal(missingRow.status, 1)
    assert.ok(missingRow.stderr.includes('no row for kind "video"'), missingRow.stderr)
    writeFileSync(map, original.replace('(renpy.md)', '(no-such-file.md)'))
    const deadLink = run()
    assert.equal(deadLink.status, 1)
    assert.ok(deadLink.stderr.includes('story reads no-such-file.md'), deadLink.stderr)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('check.mjs fails when a lessons file is not linked from docs/MAP.md or the memory template grows past 3 KB', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    writeFileSync(join(copy, 'docs/new-lessons.md'), '# New\n\n## Lessons\n\n- 2026-10-25: a lesson nobody indexed\n')
    const memory = join(copy, '.claude/skills/operator/templates/project-memory.md')
    writeFileSync(memory, readFileSync(memory, 'utf8') + 'x'.repeat(3072))
    const r = run()
    assert.equal(r.status, 1)
    for (const want of ['docs/new-lessons.md: holds lessons but docs/MAP.md does not link it', 'project-memory.md: 3 KB or more']) assert.ok(r.stderr.includes(want), `missing: ${want}\n${r.stderr}`)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})


// Team guard: an Agent call or thread start without `model` is refused; an agent file with its own
// `model:` passes; SessionStart prints the TEAMS.md pointer.
const teamFile = join(root, 'global/team-guard.mjs')
// The brief block's must-have lines (operator/briefs.md); a thread start without them is blocked.
const FULL = '\nGate: Reviewer thread before owner\nItem: M30\nPlan: #714\nAcceptance: node --test passes\nThreads: list_threads checked, none open on this topic\nModel: claude-x-1\nSkills: roles/programmer.md, game-3d, game-ux, game-study\nDone when: node --test passes. Stop when: two rounds.\nStart: read MEMORY.md, then CLAUDE.md\nLevel: n/a fixture slice, no play or look change\nPrior art: none, because a test brief'
const runTeam = (mode, payload, env = {}) => spawnSync(process.execPath, [teamFile, mode], {
  input: JSON.stringify(payload), encoding: 'utf8', timeout: 5000, env: { ...process.env, CLAUDE_CODE_CHILD_SESSION: '', ...env },
})

test('team guard: blocks Agent and thread starts without model, passes with one', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  try {
    const agent = (input) => runTeam('pre', { cwd, tool_name: 'Agent', tool_input: input })
    assert.equal(agent({ subagent_type: 'general-purpose', prompt: 'x' }).status, 2)
    assert.match(agent({ prompt: 'x', model: ' ' }).stderr, /docs\/TEAMS\.md/)
    assert.equal(agent({ subagent_type: 'general-purpose', prompt: 'x', model: 'haiku' }).status, 0)
    const start = (tool, input) => runTeam('pre', { cwd, tool_name: tool, tool_input: input }).status
    assert.equal(start('mcp__hearthbot__start_thread_session', { brief: 'x' }), 2)
    assert.equal(start('mcp__claude-code-remote__create_session', { prompt: 'x' }), 2)
    assert.equal(start('mcp__hearthbot__start_thread_session', { brief: `Role: Programmer · Kit: setup · Size: S${FULL}`, model: 'claude-x-1' }), 0)
    assert.match(runTeam('pre', { cwd, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: 'fix the login', model: 'claude-x-1' } }).stderr, /stamp line `Role:/, 'a brief without Role, Kit and Size is blocked')
    assert.equal(start('mcp__hearthbot__start_thread', { brief: `Role: none · Kit: setup · Size: S${FULL}`, model: 'claude-x-1' }), 0, 'a small task without a role passes')
    const bare = FULL.replace(/\nPrior art:.*$/, '')
    const m = (extra, size = 'M') => runTeam('pre', { cwd, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `Role: ${size === 'S' ? 'Programmer' : 'Planner'} · Kit: app · Size: ${size}${bare}${extra}`, model: 'claude-x-1' } })
    assert.match(m('').stderr, /Prior art:/, 'an M brief without prior art is blocked')
    assert.match(m('', 'S').stderr, /Prior art:/, 'an S brief too (yskills 2026-11-03: research before guessing)')
    assert.equal(m('\nPrior art: <what was checked>').status, 2, 'the placeholder does not count')
    assert.equal(m('\nPrior art: bmad-code-org/BMAD-METHOD and our operator roles checked; adapt ours, because hearthbot threads').status, 0)
    assert.equal(start('Bash', { command: 'ls' }), 0)
    assert.equal(start('mcp__hearthbot__post_message', { text: 'x' }), 0)
    assert.equal(runTeam('pre', { cwd, tool_name: 'Agent', tool_input: { prompt: 'x' } }, { CLAUDE_SETUP_TEAM_GUARD: 'off' }).status, 0)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

// yskills 2026-11-01: an Animator brief was blocked because the role was not in the Roster.
// yskills 2026-11-12: "Writer", "Storyteller" and "Story Writer" were all refused and the coordinator had to guess. The refusal names the roles the kit accepts.
test('team guard: an unknown or wrong role is refused with the roles that kit accepts; Story Writer and Story Editor are Roster roles on story', async () => {
  const { decide, rolesForKit } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = (role, kit, size = 'M') => ({ brief: `Role: ${role} · Kit: ${kit} · Size: ${size}\nPrior art: docs/TEAMS.md and mods/setup-domains/skills/storyteller checked; adapt, because the story team exists${FULL.replace(/\nGate:[^\n]*/, '')}\nGate: Reviewer · story gate before owner`, title: `${role} · kapitel`, model: 'claude-x-1' })
  const out = (role, kit) => decide('mcp__hearthbot__start_thread', brief(role, kit), [], [], teams).block ?? ''
  assert.deepEqual(out('Story Writer', 'story'), '', 'Story Writer passes on story')
  assert.match(out('Storyteller', 'story'), /is no role.*on the story kit pick one of .*Story Writer, Story Editor/, 'an unknown role lists the story kit roles')
  assert.match(out('Writer', 'story'), /not on the `story` kit's team.*pick one of .*Story Writer/, 'a Roster role from another kit lists the story kit roles')
  assert.doesNotMatch(out('Storyteller', 'story'), /Hook Checker|Caption Writer/, 'the list is the kit\'s, not the whole Roster')
  assert.ok(rolesForKit(teams, 'story').includes('Story Editor') && !rolesForKit(teams, 'story').includes('Writer'))
  assert.ok(!rolesForKit(teams, 'site').includes('Story Writer'), 'Story Writer is skipped on site')
  assert.deepEqual(rolesForKit(teams, 'nonsense'), [])
})

// Asset intake PR: the Character TD is a Roster role on the game and story kits (yskills 2026-11-12: fitting is a 3D modeller's job).
test('team guard: a Character TD thread starts on game and story, needs the Gate and Sheet lines, a typo in the role blocks', async () => {
  const { decide } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = (kit, { role = 'Character TD', size = 'M', gate = true, sheet = true } = {}) => ({ brief: `Role: ${role} · Kit: ${kit} · Size: ${size}\nPrior art: docs/clothing-pipeline.md and mods/setup-domains/skills/asset-intake checked; adapt, because the fit rules exist${FULL.replace(/\nGate:[^\n]*/, '')}${gate ? '\nGate: Reviewer · gate asset intake before owner' : ''}${sheet ? '\nSheet: n/a intake of a download, no new body or look' : ''}\nPre-gate: gate/hoodie/PREGATE.md`, title: `${role} · hoodie`, model: 'claude-x-1' })
  for (const kit of ['game', 'story']) assert.deepEqual(decide('mcp__hearthbot__start_thread', brief(kit), [], [], teams), {}, `Character TD passes on ${kit}`)
  for (const kit of ['site', 'app', 'setup']) assert.match(decide('mcp__hearthbot__start_thread', brief(kit), [], [], teams).block ?? '', /not on the `\w+` kit's team/, `Character TD is skipped on ${kit}`)
  assert.equal(decide('mcp__hearthbot__start_thread', brief('game', { gate: false }), [], [], teams).block, undefined, 'size M without the Gate line is a recoverable gap, no block (#761)')
  assert.match(decide('mcp__hearthbot__start_thread', brief('game', { sheet: false }), [], [], teams).block ?? '', /Sheet:/, 'a modelling role names its sheet or says n/a')
  assert.match(decide('mcp__hearthbot__start_thread', brief('game', { role: 'Character TDX' }), [], [], teams).block ?? '', /no role in docs\/TEAMS\.md/, 'a typo in the role name still blocks')
  assert.match(decide('mcp__hearthbot__start_thread', { ...brief('game'), model: 'claude-haiku-x' }, [], [], teams).block ?? '', /runs on/, 'Haiku is not a Character TD tier')
})

test('team guard: an Animator thread starts on the game and story kits, on Sonnet, not on site or setup', async () => {
  const { decide } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = (kit, size = 'M') => ({ brief: `Role: Animator · Kit: ${kit} · Size: ${size}\nPrior art: docs/game-pipeline.md and our blender-body skill checked; adapt, because the key-pose library exists${FULL}\nPre-gate: gate/fenster/PREGATE.md\nSheet: n/a scene animation, no body or outfit model change`, title: 'Animator · fenster', model: 'claude-x-1' })
  for (const kit of ['game', 'story']) assert.deepEqual(decide('mcp__hearthbot__start_thread', brief(kit), [], [], teams), {}, `Animator passes on ${kit}`)
  for (const kit of ['site', 'app', 'setup']) assert.match(decide('mcp__hearthbot__start_thread', brief(kit), [], [], teams).block ?? '', /not on the `\w+` kit's team/, `Animator is skipped on ${kit}`)
  assert.match(decide('mcp__hearthbot__start_thread', { ...brief('game'), model: 'claude-opus-x' }, [], [], teams).block ?? '', /runs on sonnet/, 'the Animator runs on Sonnet')
  const why = { ...brief('game'), model: 'claude-opus-x' }
  why.brief = why.brief.replace('Prior art:', 'Model: opus (hard posing judged by the image)\nPrior art:')
  assert.deepEqual(decide('mcp__hearthbot__start_thread', why, [], [], teams), {}, 'Opus passes for posing when the brief says why')
})

test('team guard: a size L Programmer brief needs a Tester line first', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  try {
    const start = (brief) => runTeam('pre', { cwd, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `${brief}${FULL}\nPrior art: checked templates/new-project; adapt it, because it has auth`, model: 'claude-x-1' } })
    const r = start('Role: Programmer · Kit: app · Size: L\nModel: x')
    assert.equal(r.status, 2)
    assert.match(r.stderr, /Tester/)
    assert.equal(start('Role: Programmer · Kit: app · Size: L\nTester: Tester · social app\nModel: x').status, 0)
    assert.equal(start('Role: Planner then Programmer · Kit: setup · Size: L').status, 2)
    assert.equal(start('Role: Programmer · Kit: app · Size: M').status, 0)
    assert.equal(start('Role: Tester · Kit: app · Size: L').status, 0)
    assert.equal(start('Role: Programmer · Kit: app · Size: L\nTester:   ').status, 2, 'an empty Tester line does not count')
    assert.equal(start('**Role:** Programmer · Kit: app · size: l').status, 2, 'markdown and lowercase do not hide an L Programmer')
    assert.equal(start('Size: L\nRole: Programmer · Kit: app').status, 2, 'Size before Role does not hide it')
    assert.equal(start('Role: Programmer · Kit: app · Size: L\nTester: <its thread id or title>').status, 2, 'the unfilled placeholder does not count')
    assert.equal(start('Role: Programmer · Kit: app · Size: L\nTester: none').status, 2)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test('team guard: an agent file with its own model passes, one without does not', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  try {
    cpSync(join(root, '.claude/agents/code-reviewer.md'), join(cwd, '.claude/agents/code-reviewer.md'), { recursive: true })
    writeFileSync(join(cwd, '.claude/agents/plain.md'), '---\nname: plain\ndescription: x\n---\nbody model: opus\n')
    const agent = (type) => runTeam('pre', { cwd, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } }).status
    assert.equal(agent('code-reviewer'), 0)
    assert.equal(agent('plain'), 2)
    assert.equal(agent('../code-reviewer'), 2)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

test('team guard: SessionStart prints the TEAMS.md pointer', () => {
  const out = JSON.parse(runTeam('start', { cwd: root }, { CLAUDE_SETUP_BOOT_FETCH: 'off' }).stdout)
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart')
  assert.match(out.hookSpecificOutput.additionalContext, /docs\/TEAMS\.md/)
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /Boot \(claude-setup\)/, 'a checkout loads CLAUDE.md itself')
})

// Cloud thread 2026-11-12: it starts in /home/user with the checkout in /home/user/claude-setup. The harness loads that
// CLAUDE.md anyway (seen in the thread's own first message), so the boot card was a second copy (2.6k tokens per call).
test('team guard: a checkout one folder below the cwd counts as loaded, no boot copy', () => {
  const home = mkdtempSync(join(tmpdir(), 'team-home-'))
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  const env = { CLAUDE_SETUP_HOME: home, CLAUDE_SETUP_BOOT_FETCH: 'off', CLAUDE_CODE_CHILD_SESSION: '' }
  try {
    for (const f of ['CLAUDE.md', 'docs/TEAMS.md', 'docs/MAP.md']) cpSync(join(root, f), join(home, '.claude/claude-setup', f))
    const start = (id = 'c1') => JSON.parse(runTeam('start', { cwd, session_id: id }, env).stdout).hookSpecificOutput.additionalContext
    assert.match(start(), /Working for yskills|Boot \(claude-setup\)/, 'without the checkout the boot copy is printed')
    mkdirSync(join(cwd, 'claude-setup'))
    cpSync(join(root, 'CLAUDE.md'), join(cwd, 'claude-setup/CLAUDE.md'))
    assert.match(start('c2'), /^Team rule \(claude-setup docs\/TEAMS\.md\)/, 'with the checkout one folder down only the pointer is printed')
    assert.doesNotMatch(start('c2'), /Working for yskills|Boot \(claude-setup\)/, 'no second copy of CLAUDE.md')
    assert.equal(existsSync(join(home, '.claude/claude-setup/booted/c2.rules')), false, 'no rules mark: the file was not injected')
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(cwd, { recursive: true, force: true }) }
})

// Incident 2026-10-26: the project chat has no checkout, so CLAUDE.md never loaded and the
// coordinator started threads with guessed models. Without a checkout the card names the files to
// read, and a thread start waits until the transcript shows TEAMS.md and CLAUDE.md were read.
test('team guard: boot card without a checkout, thread start blocked until the rules were read', () => {
  const home = mkdtempSync(join(tmpdir(), 'team-home-'))
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  const env = { CLAUDE_SETUP_HOME: home, CLAUDE_SETUP_BOOT_FETCH: 'off' }
  try {
    const card = JSON.parse(runTeam('start', { cwd }, env).stdout).hookSpecificOutput.additionalContext
    assert.match(card, /Boot \(claude-setup\)[\s\S]*add_repo[\s\S]*CLAUDE\.md[\s\S]*TEAMS\.md/)
    assert.ok(card.length < 10_000, 'hook output over 10,000 characters is cut to a preview')
    for (const f of ['CLAUDE.md', 'docs/TEAMS.md', 'docs/MAP.md']) cpSync(join(root, f), join(home, '.claude/claude-setup', f))
    const rules = JSON.parse(runTeam('start', { cwd, session_id: 's1' }, env).stdout).hookSpecificOutput.additionalContext
    assert.ok(rules.includes(readFileSync(join(root, 'CLAUDE.md'), 'utf8').replace(/\r/g, '')) && rules.length < 10_000, 'CLAUDE.md itself, whole, under the cap')
    const transcript = join(cwd, 't.jsonl')
    const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
    const start = () => runTeam('pre', { cwd, transcript_path: transcript, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `Role: Programmer · Kit: setup · Size: S${FULL}`, model: 'claude-x-1' } }, env)
    writeFileSync(transcript, [use('Agent', { prompt: 'read docs/TEAMS.md and CLAUDE.md of claude-setup', model: 'haiku' }), 'not json'].join('\n'))
    const r = start()
    assert.equal(r.status, 2, 'an Agent prompt naming the files is not a read')
    assert.match(r.stderr, /CLAUDE\.md and TEAMS\.md/)
    writeFileSync(transcript, use('Read', { file_path: `${home}/.claude/claude-setup/docs/TEAMS.md` }))
    assert.match(start().stderr, /read the rules before starting a thread: CLAUDE\.md \(/)
    writeFileSync(transcript, [use('Read', { file_path: `${home}/.claude/claude-setup/docs/TEAMS.md` }), use('mcp__github__get_file_contents', { owner: 'yverse-studio', repo: 'claude-setup', path: 'CLAUDE.md' })].join('\n'))
    assert.equal(start().status, 0)
    writeFileSync(join(cwd, 'CLAUDE.md'), readFileSync(join(root, 'CLAUDE.md'), 'utf8'))
    writeFileSync(transcript, use('Bash', { command: 'grep -n Roster docs/TEAMS.md' }))
    assert.equal(start().status, 0, 'with a checkout only TEAMS.md is needed')
    assert.equal(runTeam('pre', { cwd: join(root, 'docs'), transcript_path: transcript, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `Role: Programmer · Kit: setup · Size: S${FULL}`, model: 'claude-x-1' } }, env).status, 0, 'a subfolder of a checkout loads CLAUDE.md too')
    writeFileSync(transcript, '')
    assert.equal(start().status, 2)
    assert.equal(runTeam('pre', { cwd, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `Role: Programmer · Kit: setup · Size: S${FULL}`, model: 'claude-x-1' } }, env).status, 0, 'no transcript, no read check')
  } finally { for (const d of [home, cwd]) rmSync(d, { recursive: true, force: true }) }
})

test('check.mjs fails on a dead TEAMS.md section ref or a MAP.md Kits ref', () => {
  const copy = mkdtempSync(join(tmpdir(), 'guards-repo-'))
  try {
    cpSync(root, copy, { recursive: true, filter: (p) => !p.includes(`${join(root, '.git')}`) })
    const run = () => spawnSync(process.execPath, [join(copy, 'scripts', 'check.mjs')], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const briefs = join(copy, '.claude/skills/operator/briefs.md')
    writeFileSync(briefs, readFileSync(briefs, 'utf8') + '\nSee `docs/TEAMS.md` (The teams) and `docs/MAP.md` (Kits).\n')
    const r = run()
    assert.equal(r.status, 1)
    for (const want of ['docs/TEAMS.md (The teams), which has no such section', 'points to the Kits in docs/MAP.md']) assert.ok(r.stderr.includes(want), `missing: ${want}\n${r.stderr}`)
  } finally { rmSync(copy, { recursive: true, force: true }) }
})

test('team guard: the registered matchers catch Agent and the thread-start tools only', () => {
  for (const f of ['install.mjs', 'global/hooks/hooks.json']) {
    const m = f === 'install.mjs' ? readFileSync(join(root, f), 'utf8').match(/\['?"?PreToolUse'?"?, ['"]([^'"]+)['"], ['"]pre['"]\]/)?.[1] : pluginMatcher(/team-guard\.mjs" pre$/)
    assert.ok(m, `${f}: no team-guard PreToolUse matcher`)
    const re = new RegExp(`^(?:${m})$`)
    for (const t of ['Agent', 'Task', 'mcp__hearthbot__start_thread', 'mcp__hearthbot__start_thread_session', 'mcp__claude-code-remote__create_session']) assert.ok(re.test(t), `${f}: ${t}`)
    for (const t of ['Bash', 'mcp__hearthbot__message_thread', 'mcp__hearthbot__start_remote_control']) assert.ok(!re.test(t), `${f}: ${t}`)
  }
})

test('rule guard: blocks the rules that were text only, passes the normal calls', async () => {
  const { decide, commitSubjects, promptContext, REPLY_MAX_CHARS } = await import('../global/rule-guard.mjs')
  const { STOP_WORD } = await import('../global/gate-rounds.mjs')
  const blocked = [
    ['mcp__github__update_pull_request', { reviewers: ['yskills'] }],
    ['mcp__github__issue_write', { method: 'update', assignees: ['YSkills'] }],
    ['mcp__github__create_pull_request', { reviewers: ['yskills'] }],
    ['Bash', { command: 'gh pr create --title x --reviewer yskills' }],
    ['Bash', { command: 'git commit -m "update stuff"' }],
    ['Bash', { command: "git commit -m \"$(cat <<'EOF'\nadded hook\n\nbody\nEOF\n)\"" }],
    ['mcp__hearthbot__post_message', { text: 'x'.repeat(REPLY_MAX_CHARS + 1) }],
    ['mcp__hearthbot__post_message', { text: Array.from({ length: 16 }, (_, i) => `line ${i}`).join('\n') }],
    ['Artifact', { file_path: '/tmp/x.html' }],
    ['Artifact', { action: 'publish', type_url: 'https://claude.ai/x' }],
    ['mcp__remote-devices__create_artifact', { id: 'x' }],
  ]
  for (const [tool, input] of blocked) assert.match(decide(tool, input, {}) ?? '', /^rule-guard:/, `${tool} ${JSON.stringify(input)}`)
  assert.match(decide('WebFetch', { url: 'https://x' }, { CLAUDE_CODE_REMOTE: 'true' }), /rule-guard\.mjs read 'https:\/\/x'/)
  const passed = [
    ['mcp__github__update_pull_request', { reviewers: ['someone'] }],
    ['mcp__github__create_pull_request', { title: 'x' }],
    ['Bash', { command: 'git commit -m "feat: rules enforce themselves"' }],
    ['Bash', { command: "git commit -m \"$(cat <<'EOF'\nfix(guard): short reply\n\nbody\nEOF\n)\"" }],
    ['Bash', { command: 'git commit --amend --no-edit' }],
    ['Bash', { command: 'git status && npm test' }],
    ['mcp__hearthbot__post_message', { text: 'Fertig: PR #320 ist drin. Live: https://x.yverse.workers.dev' }],
    ['Artifact', { url: 'https://claude.ai/artifact/TmQ7UpL6EPjXKkpR9S4kJT', file_path: '/tmp/hq.html' }],
    ['Artifact', { action: 'read', url: 'https://claude.ai/artifact/x' }],
    ['WebFetch', { url: 'https://x' }],
  ]
  for (const [tool, input] of passed) assert.equal(decide(tool, input, {}), null, `${tool} ${JSON.stringify(input)}`)
  assert.equal(decide('Artifact', { file_path: '/tmp/x.html' }, { CLAUDE_SETUP_NEW_ARTIFACT: 'yes' }), null)
  assert.deepEqual(commitSubjects('git log --oneline'), [])
  // Gate review 2026-10-27: only a real commit is checked, every commit in the command is.
  for (const c of [`echo "remember: git commit -m 'wip stuff' later"`, `grep -rn "git commit -m 'x'" docs/`, 'git merge --no-commit -m "stuff" topic', 'git log --grep=commit -m "x"',
    "cat > a.md <<'EOF'\n# Title\nEOF\ngit add a.md && git commit -m \"docs: add a\""]) assert.equal(decide('Bash', { command: c }, {}), null, c)
  for (const c of ['git commit -am "wip"', 'git commit -m "feat: a" && git commit -m "bad"', 'git commit -m wip', 'cd x; git -C repo commit -m "oops"', 'if x; then git commit -m "bad"; fi']) assert.match(decide('Bash', { command: c }, {}) ?? '', /conventional/, c)
  assert.equal(decide('Bash', { command: 'gh pr create --title x --assignee yskills-claude' }, {}), null, 'the bot account is fine')
  assert.match(decide('Bash', { command: 'gh pr create -t x -r yskills' }, {}) ?? '', /never request a review from or assign/)
  assert.equal(decide('Artifact', { file_path: '/tmp/hq.html' }, {}, ['/tmp/hq.html']), null, 'republishing an Artifact this session updated by url')
  assert.match(decide('Artifact', { type_url: 'u', title: 'x', file_path: '/tmp/hq.html' }, {}, ['/tmp/hq.html']) ?? '', /only Artifact/)
  assert.match(promptContext('<wake><message trigger="true" from="human">Stopp!</message></wake>', STOP_WORD), /said stop/)
  assert.equal(promptContext('stop the server on port 8787 please', STOP_WORD), '')
})

test('rule guard: hook entry blocks with exit 2 and the off switch works', () => {
  const script = join(root, 'global/rule-guard.mjs')
  const run = (mode, input, env = {}) => spawnSync(process.execPath, [script, mode], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env } })
  const pr = { tool_name: 'mcp__github__update_pull_request', tool_input: { reviewers: ['yskills'] } }
  assert.equal(run('pre', pr).status, 2)
  assert.equal(run('pre', pr, { CLAUDE_SETUP_RULE_GUARD: 'off' }).status, 0)
  assert.equal(run('prompt', { prompt: 'hello' }).status, 0)
})

// yskills 2026-10-27: every thread always knows exactly which role it has.
test('rule guard: the spawn brief names a role, the thread gets its Roster row and playbook once', async () => {
  const script = join(root, 'global/rule-guard.mjs')
  const session = `t${process.pid}${Date.now()}`
  const run = (prompt) => spawnSync(process.execPath, [script, 'prompt'], { input: JSON.stringify({ prompt, cwd: root, session_id: session }), encoding: 'utf8' })
  const wake = (reason, body) => `<wake reason="${reason}">\n<relay>\n  <note>\n      ${body}\n  </note>\n</relay>\n</wake>`
  assert.doesNotMatch(run(wake('mention', 'Role: Tester · Kit: app · Size: L')).stdout, /you are the/, 'a later wake quoting a brief is not this thread\'s role')
  const out = JSON.parse(run(wake('spawn', 'Role: Reviewer · Kit: setup · Size: S\nModel: sonnet')).stdout).hookSpecificOutput.additionalContext
  assert.match(out, /you are the Reviewer[\s\S]*Model: Opus[\s\S]*# Reviewer/)
  assert.ok(out.length < 10_000, 'hook output over 10,000 characters is cut to a preview')
  assert.doesNotMatch(run(wake('spawn', 'Role: Reviewer · Kit: setup · Size: S')).stdout, /you are the/, 'once per session')
  const { roleOf } = await import('../global/rule-guard.mjs')
  assert.equal(roleOf('Role: Evil', '| Evil ([`x.md`](../../../etc/passwd.md)) | a | b | c | d |').path, null, 'a path outside a roles folder is never read')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  assert.equal(roleOf('Role: Programmer for the app · Kit: app', teams).name, 'Programmer', 'a Roster name followed by words')
  assert.equal(roleOf('Role: Social Lead · Kit: social', teams)?.name, 'Social Lead')
  // 2026-11-12: a project thread's first transcript entry starts with a <session-context> block, the spawn wake
  // comes after it; the lookup anchored at the start of the entry never found the brief, so no role card arrived.
  const { spawnPrompt, roleCard } = await import('../global/rule-guard.mjs')
  const entry = JSON.stringify({ type: 'user', message: { content: `<session-context nonce="x">\n- Every thread brief: stamp line Role: Kit: Size:\n</session-context nonce="x">\n\n${wake('spawn', 'Role: Tester · Kit: app · Size: L')}` } })
  const found = spawnPrompt('<wake reason="mention">hi</wake>', entry)
  assert.match(found, /^<wake reason="spawn">/, 'the brief is found behind a leading context block, cut at the spawn wake')
  assert.equal(roleOf(found, teams)?.name, 'Tester')
  assert.match(roleCard({ name: 'Tester', path: 'p.md', row: 'Job: x.' }, '# Tester'), /first line of your first checklist/, 'the thread shows which role and playbook it loaded')
  assert.doesNotMatch(spawnSync(process.execPath, [script, 'prompt'], { input: JSON.stringify({ prompt: '<coordinator-relay>\nRole: Tester · Kit: app · Size: L\n</coordinator-relay>', cwd: root, session_id: `${session}b` }), encoding: 'utf8' }).stdout, /you are the/, 'a relay that is not the spawn one')
})

// yskills 2026-10-27: a guard fix on main reaches every session at its next start, no cloud rebuild.
test('team guard: refresh replaces only installed guards, and only with a whole, parsing copy', async () => {
  const { GUARD_FILES } = await import('../global/team-guard.mjs')
  for (const f of GUARD_FILES) assert.ok(readFileSync(join(root, 'global', f), 'utf8').startsWith('#!/usr/bin/env node'), `${f} must start with the node shebang the refresh checks`)
  // #880: the cloud installs them through the setup-guards plugin's mirror
  const { MIRROR_FILES } = await import('../global/team-guard.mjs')
  for (const f of GUARD_FILES) assert.ok(MIRROR_FILES.includes(f), `the mirror installs ${f}`)
})

// yskills 2026-10-27: threads that handed off or finished stayed open.
test('rule guard: a finished thread that did not resolve itself is sent back once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stop-'))
  const t = join(dir, 't.jsonl')
  const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
  const stop = (extra = {}) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'stop'], { input: JSON.stringify({ transcript_path: t, ...extra }), encoding: 'utf8' }).stdout
  try {
    const spawn = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">brief</wake>' } })
    writeFileSync(t, use('mcp__hearthbot__post_message', { text: 'Done: PR 3 merged, live https://x' }))
    assert.equal(stop(), '', 'the coordinator posts Done: lines too and is no thread')
    writeFileSync(t, [spawn, use('mcp__hearthbot__post_message', { text: 'Done: PR 3 merged, live https://x' })].join('\n'))
    assert.match(JSON.parse(stop()).reason, /set_thread_resolved/)
    assert.equal(stop({ stop_hook_active: true }), '', 'never twice in a row')
    writeFileSync(t, [spawn, use('mcp__hearthbot__post_message', { text: 'Handoff: /mnt/project-files/x/handoff/2026-10-27-y.md' }), use('mcp__hearthbot__set_thread_resolved', { resolved: true })].join('\n'))
    assert.equal(stop(), '')
    writeFileSync(t, [spawn, use('mcp__hearthbot__post_message', { text: 'PR is up, gate runs' })].join('\n'))
    assert.equal(stop(), '', 'work still going')
    writeFileSync(t, [spawn, use('mcp__hearthbot__post_message', { text: 'Done: part 1 live' }), use('Bash', { command: 'npm test' })].join('\n'))
    assert.equal(stop(), '', 'a Done: line followed by more work is a part, not the end')
    writeFileSync(t, [spawn, use('mcp__hearthbot__post_message', { text: 'Done: all live' }), use('mcp__hearthbot__update_progress_checklist', { text: 'x' })].join('\n'))
    assert.match(JSON.parse(stop()).reason, /set_thread_resolved/, 'a checklist update after the result does not count as more work')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// Gate review 2026-10-27: a guard missing on main must not stop the boot files from refreshing.
test('team guard: refresh keeps the boot files when a guard is missing on main', async () => {
  const { refresh } = await import('../global/team-guard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'refresh-'))
  const bin = mkdtempSync(join(tmpdir(), 'fakecurl-'))
  const old = process.env.PATH
  try {
    // A fake curl: writes each -o target for docs, fails (exit 22, no file) for global/*.
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nrc=0\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3\n    case "$url" in *global/*) rc=22 ;; *CLAUDE.md) mkdir -p "$(dirname "$out")"; echo '# Working for yskills' > "$out" ;; *) mkdir -p "$(dirname "$out")"; echo doc > "$out" ;; esac\n  else shift; fi\ndone\nexit $rc\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'rule-guard.mjs'), '#!/usr/bin/env node\n// old\n')
    process.env.PATH = `${bin}:${old}`
    if (process.platform === 'win32') return
    refresh(dir)
    assert.match(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), /Working for yskills/)
    assert.match(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), /\/\/ old/, 'the installed guard stays when main has none')
  } finally { process.env.PATH = old; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// #880: a plugin root as the mirror reads it: the repo's global/ files, the guards replaced by `guard(f)`, a matching guards.json.
function pluginRootWith(guard, extra = {}) {
  const src = mkdtempSync(join(tmpdir(), 'plugroot-'))
  cpSync(join(root, 'global'), src, { recursive: true })
  if (guard) for (const f of GUARD_FILES) writeFileSync(join(src, f), guard(f))
  for (const [f, text] of Object.entries(extra)) writeFileSync(join(src, f), text)
  writeFileSync(join(src, 'guards.json'), JSON.stringify(guardSetManifest((f) => readFileSync(join(src, f), 'utf8'))))
  return src
}
const mainOf = (src) => readFileSync(join(src, 'guards.json'), 'utf8') // #946: the mirror checks against main's manifest; here the root's stands in

// Routing test 2026-10-27: the self-update never replaced a guard, because `node --check` read the
// `.new` download as CommonJS and failed on `import`; a cached cloud image then kept its old guards.
test('team guard: the mirror replaces an installed guard with the plugin\'s ES module copy', async () => {
  const { mirror } = await import('../global/team-guard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'mirror-'))
  const src = pluginRootWith(() => '#!/usr/bin/env node\nimport { join } from "node:path"\n// new\n')
  try {
    writeFileSync(join(dir, 'rule-guard.mjs'), '#!/usr/bin/env node\n// old\n')
    assert.equal(mirror(dir, src, mainOf(src)), true)
    assert.match(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), /\/\/ new/)
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('.new')), [], 'no copy is left behind')
  } finally { for (const d of [dir, src]) rmSync(d, { recursive: true, force: true }) }
})

// Live bug 2026-11-12: a cloud image pasted before the round counter existed never got it, because refresh only
// updated guards already on disk; rule-guard then said "counter could not load" and refused posts and merges.
test('team guard: fillMissing fetches a guard file the image never installed; refresh(only) fetches just what it names', async () => {
  const { refresh, fillMissing, GUARD_FILES } = await import('../global/team-guard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'refresh-'))
  const bin = mkdtempSync(join(tmpdir(), 'fakecurl-'))
  const old = process.env.PATH
  try {
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3\n    mkdir -p "$(dirname "$out")"\n    case "$url" in *global/*) printf '#!/usr/bin/env node\\n// new\\n' > "$out" ;; *CLAUDE.md) echo '# Working for yskills' > "$out" ;; *) echo doc > "$out" ;; esac\n  else shift; fi\ndone\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'rule-guard.mjs'), '#!/usr/bin/env node\n// old\n')
    process.env.PATH = `${bin}:${old}`
    if (process.platform === 'win32') return
    fillMissing(dir)
    for (const f of GUARD_FILES) assert.ok(existsSync(join(dir, f)), `${f} is installed when missing`)
    assert.match(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), /\/\/ old/, 'an installed guard is left to the mirror')
    refresh(dir, ['rule-guard.mjs'])
    assert.match(readFileSync(join(dir, 'rule-guard.mjs'), 'utf8'), /\/\/ new/, 'a named guard is replaced')
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('.new')), [], 'no download is left behind')
    rmSync(join(dir, 'context-guard.mjs'), { force: true })
    refresh(dir, ['rule-guard.mjs'])
    assert.ok(!existsSync(join(dir, 'context-guard.mjs')), 'a partial refresh (only) fetches only what it was asked for')
  } finally { process.env.PATH = old; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// Gate review 2026-11-12: a cloud container restarts from the cached image every session, so the old start hook
// never installs the new counter. The first call that needs it must fetch it itself, from an image that has
// only the two guards (the live case), not from a dir the new refresh already filled.
test('rule guard: a missing round counter is fetched on first use, a verdict post is then judged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cachedimage-'))
  const bin = mkdtempSync(join(tmpdir(), 'fakecurl-'))
  const old = process.env.PATH
  try {
    for (const f of ['rule-guard.mjs', 'team-guard.mjs']) cpSync(join(root, 'global', f), join(dir, f))
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3\n    mkdir -p "$(dirname "$out")"\n    case "$url" in *global/gate-rounds.mjs) printf '#!/usr/bin/env node\\nexport const gateStep = () => "counter says no"\\nexport const gateBrief = () => ""\\n' > "$out" ;; esac\n  else shift; fi\ndone\n`, { mode: 0o755 })
    process.env.PATH = `${bin}:${old}`
    if (process.platform === 'win32') return
    const { gateBlock } = await import(pathToFileURL(join(dir, 'rule-guard.mjs')).href)
    const post = { owner: 'o', repo: 'r', pullNumber: 1, body: 'Gate 5/5 (S, round 1)' }
    assert.match(await gateBlock('mcp__github__add_issue_comment', post, () => '', 'sonnet', true), /counter says no/, 'the fetched counter judged the post')
    assert.ok(existsSync(join(dir, 'gate-rounds.mjs')), 'the counter is installed')
  } finally { process.env.PATH = old; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// M47 follow-up (fresh thread 2026-11-12 15:01: no guard line, no checklists.md, one guard file missing; the test uses attempt-guard.mjs as that guard): the cached image's old
// team-guard runs the start refresh with its own old lists, so files added later never arrive. The fresh rule-guard on disk
// fills in what its team-guard lists and the disk lacks, then names the version, on the spawn prompt and on the lookup path.
// S10 (a): merged means live. A cached image's old team-guard refreshes first, then runs the refreshed copy once, so a merged
// start-hook change reaches the session (#531 did not, 2026-11-13 00:26).
test('team guard: start prints what a newer installed copy prints, once (the mirror replaced it meanwhile)', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'start-home-'))
  const bin = mkdtempSync(join(tmpdir(), 'fakecurl-'))
  const cwd = mkdtempSync(join(tmpdir(), 'chat-'))
  try {
    const dir = join(home, '.claude', 'claude-setup')
    mkdirSync(dir, { recursive: true })
    // The real hook runs the INSTALLED file, so the old copy is the guard itself, installed.
    cpSync(teamFile, join(dir, 'team-guard.mjs'))
    const runInstalled = (payload, env) => spawnSync(process.execPath, [join(dir, 'team-guard.mjs'), 'start'], { input: JSON.stringify(payload), encoding: 'utf8', timeout: 5000, env: { ...process.env, CLAUDE_CODE_CHILD_SESSION: '', ...env } })
    // #880: the start no longer downloads guards; plugins-refresh.sh mirrors a new team-guard in parallel. The fake curl lands that copy
    // while the boot files download, as the mirror would.
    writeFileSync(join(bin, 'fresh.mjs'), '#!/usr/bin/env node\nimport "node:path"\nprocess.stdout.write("fresh " + process.argv[2] + " " + (process.env.CLAUDE_SETUP_START_RERUN ?? "") + " " + process.env.CLAUDE_SETUP_BOOT_FETCH)\n')
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\ncp "$(dirname "$0")/fresh.mjs" "${join(dir, 'team-guard.mjs')}"\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; shift 3; mkdir -p "$(dirname "$out")"; echo doc > "$out"; else shift; fi\ndone\n`, { mode: 0o755 })
    const env = { CLAUDE_SETUP_HOME: home, PATH: `${bin}:${process.env.PATH}` }
    assert.equal(runInstalled({ cwd, session_id: 'r1' }, env).stdout, 'fresh start 1 off', 'the refreshed copy ran once, with the loop flag and no second fetch')
    cpSync(teamFile, join(dir, 'team-guard.mjs'))
    assert.doesNotMatch(runInstalled({ cwd, session_id: 'r2' }, { ...env, CLAUDE_SETUP_START_RERUN: '1' }).stdout, /^fresh/, 'with the flag set this copy answers itself')
    cpSync(teamFile, join(dir, 'team-guard.mjs'))
    writeFileSync(join(bin, 'fresh.mjs'), '#!/usr/bin/env node\n// prints nothing\n')
    assert.match(runInstalled({ cwd, session_id: 'r3' }, env).stdout, /Team rule|Boot \(claude-setup\)/, 'a new copy that prints nothing falls back to the running one')
  } finally { for (const d of [home, bin, cwd]) rmSync(d, { recursive: true, force: true }) }
})

// S10 (b): git skips a hook without the exec bit and says nothing, so the fetched pre-push must be executable and whole.
test('team guard: the mirror installs the pre-push hook executable, and a broken copy keeps the old one', async () => {
  if (process.platform === 'win32') return
  const { mirror } = await import('../global/team-guard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'hook-'))
  const good = pluginRootWith(null, { 'git-hooks/pre-push': '#!/bin/sh\necho new\n' })
  const cut = pluginRootWith(null, { 'git-hooks/pre-push': 'echo ha' })
  try {
    const hook = join(dir, 'git-hooks', 'pre-push')
    mirror(dir, good, mainOf(good))
    assert.ok((statSync(hook).mode & 0o111) !== 0, 'executable')
    assert.match(readFileSync(hook, 'utf8'), /^#!\/bin\/sh\necho new/)
    mirror(dir, cut, mainOf(cut))
    assert.match(readFileSync(hook, 'utf8'), /^#!\/bin\/sh\necho new/, 'a copy without the shebang keeps the installed hook')
  } finally { for (const d of [dir, good, cut]) rmSync(d, { recursive: true, force: true }) }
})

test('rule guard: a thread start installs the guards and boot files an old image never listed, and names them', () => {
  if (process.platform === 'win32') return
  const dir = mkdtempSync(join(tmpdir(), 'oldimage-'))
  const bin = mkdtempSync(join(tmpdir(), 'fakecurl-'))
  try {
    for (const f of ['rule-guard.mjs', 'team-guard.mjs', 'gate-rounds.mjs', 'context-guard.mjs', 'compact-guard.mjs', 'card-render.mjs']) cpSync(join(root, 'global', f), join(dir, f))
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3\n    mkdir -p "$(dirname "$out")"\n    case "$url" in *global/attempt-guard.mjs) printf '#!/usr/bin/env node\\n' > "$out" ;; *checklists.md) echo '## Garment' > "$out" ;; esac\n  else shift; fi\ndone\n`, { mode: 0o755 })
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_SETUP_RULE_GUARD: '' }
    const brief = `<wake reason="spawn"><relay>\nRole: Programmer · Kit: setup · Size: S${FULL}</relay></wake>`
    const run = (prompt, session, transcript = '') => spawnSync(process.execPath, [join(dir, 'rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt, cwd: root, session_id: session, transcript_path: transcript }), encoding: 'utf8', env }).stdout
    assert.match(run(brief, `old1${process.pid}`), /Guards in this session: [0-9a-f]{8} \(7\/7 installed\)/, 'the spawn start names all guards')
    assert.ok(existsSync(join(dir, 'attempt-guard.mjs')), 'the guard the old image never listed is installed')
    assert.ok(existsSync(join(dir, '.claude/skills/operator/checklists.md')), 'the boot file the old image never listed is installed')
    rmSync(join(dir, 'attempt-guard.mjs'))
    const transcript = join(dir, 't.jsonl')
    writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: brief } }))
    assert.match(run('<wake reason="mention"><message>hi</message></wake>', `old2${process.pid}`, transcript), /Guards in this session: [0-9a-f]{8} \(7\/7 installed\)/, 'a thread whose brief is found in the transcript gets the line too')
    const repo = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: brief, cwd: root, session_id: `old3${process.pid}` }), encoding: 'utf8', env }).stdout
    assert.match(repo, /Guards in this session/, 'a checkout still names its guards')
    assert.equal(existsSync(join(root, 'global', '.claude')), false, 'run from a git checkout, it writes no boot files into the repo')
  } finally { for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// M50 slice B: the first thread start in a project with no card or a stale one writes the whole rulebook folder from the installed copy and says so once.
test('rule guard: a thread start refreshes a stale coordinator card in its project folder, once, and never fails the start', () => {
  if (process.platform === 'win32') return
  const dir = mkdtempSync(join(tmpdir(), 'cardstart-'))
  const bin = mkdtempSync(join(tmpdir(), 'nocurl-'))
  const out = mkdtempSync(join(tmpdir(), 'projfiles-'))
  try {
    for (const f of readdirSync(join(root, 'global')).filter((x) => x.endsWith('.mjs'))) cpSync(join(root, 'global', f), join(dir, f))
    mkdirSync(join(dir, 'docs'))
    for (const f of ['TEAMS.md', 'MAP.md']) cpSync(join(root, 'docs', f), join(dir, 'docs', f))
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_PROJECT_FILES: out }
    const brief = `<wake reason="spawn"><relay>\nRole: Programmer · Kit: setup · Size: S${FULL}</relay></wake>`
    // #742: the prompt hook only starts the refresh (a detached child), it never waits for the mount; CLAUDE_SETUP_DEFER=wait runs the child's work inline so the test can see it.
    const run = (session, e = {}) => spawnSync(process.execPath, [join(dir, 'rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: brief, cwd: root, session_id: session }), encoding: 'utf8', env: { ...env, CLAUDE_SETUP_DEFER: 'wait', ...e } }).stdout
    run(`card1${process.pid}`)
    for (const f of ['COORDINATOR-CARD.md', 'ROSTER.md', 'briefs/programmer.md']) assert.ok(existsSync(join(out, 'claude-setup', f)), f)
    const had = readFileSync(join(out, 'claude-setup', 'COORDINATOR-CARD.md'), 'utf8')
    run(`card2${process.pid}`)
    assert.equal(readFileSync(join(out, 'claude-setup', 'COORDINATOR-CARD.md'), 'utf8'), had, 'a current card is left alone')
    writeFileSync(join(out, 'claude-setup', 'COORDINATOR-CARD.md'), 'Coordinator card (claude-setup 00000000, 2026-11-01).\nold')
    run(`card3${process.pid}`)
    assert.match(readFileSync(join(out, 'claude-setup', 'COORDINATOR-CARD.md'), 'utf8'), /^Coordinator card \(claude-setup [0-9a-f]{8},/, 'a stale card is refreshed')
    assert.doesNotMatch(run(`card5${process.pid}`), /Card refreshed/, 'the start text no longer waits on or reports the refresh')
    const empty = mkdtempSync(join(tmpdir(), 'projfiles2-'))
    spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: brief, cwd: root, session_id: `card4${process.pid}` }), encoding: 'utf8', env: { ...env, CLAUDE_SETUP_PROJECT_FILES: empty } })
    assert.equal(existsSync(join(empty, 'claude-setup', 'COORDINATOR-CARD.md')), false, 'run from a checkout (no docs beside the guards) it renders nothing')
    rmSync(empty, { recursive: true, force: true })
  } finally { for (const d of [dir, bin, out]) rmSync(d, { recursive: true, force: true }) }
})

// #742: the prompt hook (5 s limit) printed nothing on 3 of 3 live starts because the card refresh and the start log wrote ~35 files to the project mount
// (2.1 s to 2.4 s measured) and a missing playbook was fetched with curl (up to 4 s) before the context was printed.
test('#742: the prompt path makes no network call and no write to the project folder before it prints; the deferred step does the writes', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'p742home-'))
  const dir = join(home, '.claude', 'claude-setup') // the boot copy a cloud session has: no checkout at cwd, so setupRoot lands here
  const cwd = mkdtempSync(join(tmpdir(), 'p742cwd-'))
  const bin = mkdtempSync(join(tmpdir(), 'p742bin-'))
  const out = mkdtempSync(join(tmpdir(), 'p742out-'))
  try {
    mkdirSync(dir, { recursive: true })
    for (const f of readdirSync(join(root, 'global')).filter((x) => x.endsWith('.mjs'))) cpSync(join(root, 'global', f), join(dir, f))
    const roles = readdirSync(join(root, '.claude/skills/operator/roles')).map((f) => `.claude/skills/operator/roles/${f}`)
    for (const f of ['CLAUDE.md', 'docs/TEAMS.md', 'docs/MAP.md', 'config/persona.json', '.claude/skills/operator/checklists.md', '.claude/skills/operator/gate.md', ...roles]) { mkdirSync(join(dir, f, '..'), { recursive: true }); cpSync(join(root, f), join(dir, f)) }
    const curlLog = join(bin, 'curl.log')
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\necho "$@" >> ${curlLog}\nexit 0\n`, { mode: 0o755 })
    const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}:${process.env.PATH}`, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_PROJECT_FILES: out, CLAUDE_SETUP_DEFER: 'skip' }
    const brief = `<wake reason="spawn"><relay>\nRole: Programmer · Kit: setup · Size: S${FULL}</relay></wake>`
    const start = (session) => spawnSync(process.execPath, [join(dir, 'rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: brief, cwd, session_id: session }), encoding: 'utf8', env })
    const session = randomUUID() // a real session id (the start log refuses others), new per run (the hook leaves marks in tmpdir)
    const first = start(session)
    assert.match(first.stdout, /Your playbook, \.claude\/skills\/operator\/roles\/programmer\.md, follows/, 'outside a checkout the boot copy gives the playbook itself')
    // a missing playbook is the pointer line, and a curl fallback put back into the prompt path fails here
    rmSync(join(dir, '.claude/skills/operator/roles/programmer.md'))
    assert.match(start(randomUUID()).stdout, /Read your playbook \.claude\/skills\/operator\/roles\/programmer\.md of claude-setup/, 'a missing playbook is a pointer line')
    assert.equal(existsSync(curlLog), false, `no curl before the context is printed: ${existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : ''}`)
    assert.deepEqual(existsSync(join(out, 'claude-setup')) ? readdirSync(join(out, 'claude-setup')) : [], [], 'nothing was written to the project folder')
    const later = spawnSync(process.execPath, [join(dir, 'rule-guard.mjs'), 'deferred'], { input: JSON.stringify({ session, brief, checkNow: '', modelNote: '', guard: '', ms: 321 }), encoding: 'utf8', env })
    assert.equal(later.status, 0, later.stderr)
    assert.ok(existsSync(join(out, 'claude-setup', 'COORDINATOR-CARD.md')), 'the deferred step renders the card')
    const log = readdirSync(join(out, 'claude-setup', 'brief-log'))
    assert.equal(log.length, 1, 'and writes the start log')
    assert.equal(JSON.parse(readFileSync(join(out, 'claude-setup', 'brief-log', log[0]), 'utf8')).ms, 321)
  } finally { for (const d of [home, cwd, bin, out]) rmSync(d, { recursive: true, force: true }) }
})

// #742: the session start's fetch brings every Roster playbook and gate.md into the boot copy (TEAMS.md first, it names them), so the prompt hook reads them from disk.
test('#742: team-guard refresh downloads the Roster playbooks and gate.md named by the fetched TEAMS.md', async () => {
  if (process.platform === 'win32') return
  const dir = mkdtempSync(join(tmpdir(), 'p742boot-'))
  const bin = mkdtempSync(join(tmpdir(), 'p742serve-'))
  const old = process.env.PATH
  try {
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3\n    f="\${url#https://raw.githubusercontent.com/yverse-studio/claude-setup/main/}"; f="\${f#global/}"\n    for src in "${root}/$f" "${root}/global/$f"; do [ -f "$src" ] && mkdir -p "$(dirname "$out")" && cp "$src" "$out" && break; done\n  else shift; fi\ndone\nexit 0\n`, { mode: 0o755 })
    process.env.PATH = `${bin}:${old}`
    const { refresh, roleFiles, GATE_FILE } = await import(`${pathToFileURL(join(root, 'global/team-guard.mjs')).href}?p742`)
    refresh(dir)
    const want = roleFiles(dir)
    assert.ok(want.length > 5 && want.includes(GATE_FILE), `the Roster names its playbooks (${want.length})`)
    for (const f of want) assert.ok(existsSync(join(dir, f)), `${f} is in the boot copy`)
  } finally { process.env.PATH = old; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// #742 gate round 2: three downloads with 2.5 + 1.5 + 1.5 s max times (plus curl's 0.5 s grace each) did not fit the 5 s SessionStart hook; they share one budget.
test('#742: team-guard refresh stays under the 5 s hook limit when every download hangs until its max time', async () => {
  if (process.platform === 'win32') return
  const dir = mkdtempSync(join(tmpdir(), 'p742slow-'))
  const bin = mkdtempSync(join(tmpdir(), 'p742sleep-'))
  const old = process.env.PATH
  try {
    mkdirSync(join(dir, 'docs'), { recursive: true })
    cpSync(join(root, 'docs/TEAMS.md'), join(dir, 'docs/TEAMS.md')) // the role download has a list to ask for
    // every call sleeps to its --max-time, then fails like a curl that ran out of time (exit 28)
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = "--max-time" ] && t="$2"; shift; done\nsleep "${t:-5}"\nexit 28\n', { mode: 0o755 })
    process.env.PATH = `${bin}:${old}`
    const { refresh, REFRESH_BUDGET_MS } = await import(`${pathToFileURL(join(root, 'global/team-guard.mjs')).href}?p742slow`)
    const t0 = Date.now()
    refresh(dir)
    const took = Date.now() - t0
    assert.ok(REFRESH_BUDGET_MS <= 4500, 'the budget leaves room inside 5 s')
    assert.ok(took < 4700, `refresh took ${took} ms with every download hanging; the hook limit is 5000`)
  } finally { process.env.PATH = old; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// Plan M47: a thread's start proof names the guard version and any missing guard file.
test('team guard: the version line names the guards in force and the ones missing', async () => {
  const { guardVersion, GUARD_FILES } = await import('../global/team-guard.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'version-'))
  try {
    for (const f of GUARD_FILES) writeFileSync(join(dir, f), `#!/usr/bin/env node\n// ${f}\n`)
    const full = guardVersion(dir)
    assert.match(full, new RegExp(`^Guards in this session: [0-9a-f]{8} \\(${GUARD_FILES.length}/${GUARD_FILES.length} installed\\)\\.$`))
    writeFileSync(join(dir, 'rule-guard.mjs'), '#!/usr/bin/env node\n// changed\n')
    assert.notEqual(guardVersion(dir), full, 'a changed guard changes the version')
    rmSync(join(dir, GUARD_FILES.at(-1)))
    assert.match(guardVersion(dir), new RegExp(`MISSING ${GUARD_FILES.at(-1).replace('.', '\\.')}`))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// Routing test 2026-10-27: the project chat may run without hooks, so the thread checks its own start.
test('rule guard: a thread checks its spawn brief against TEAMS.md and sends a bad start back', async () => {
  const { briefCheck } = await import('../global/rule-guard.mjs')
  const spawn = (brief) => `<wake reason="spawn"><message>Template: x ${TEMPLATE_HASHES[0]}\n${brief}</message></wake>` // #872: stamped like a rendered brief
  assert.match(await briefCheck(spawn(`Role: Programmer · Kit: setup · Size: M${FULL}`), root), /^Title check[\s\S]*`Programmer · `[\s\S]*rename_thread/)
  assert.equal(await briefCheck(spawn(`Role: Programmer · Kit: setup · Size: S${FULL}`), root), '', 'size S needs no role title (yskills 2026-10-27)')
  assert.match(await briefCheck(spawn(`Role: none · Kit: setup · Size: S${FULL}`), root), /Brief check[\s\S]*names no role of the Roster/, 'no role is refused (yskills 2026-11-12), not waved through')
  assert.match(await briefCheck(spawn(`Role: Designer · Kit: content · Size: S${FULL}`), root), /Brief check[\s\S]*Kit: content is no kit[\s\S]*message_coordinator/)
  assert.match(await briefCheck(spawn('Make a bee video.'), root), /no `Role: · Kit: · Size:` stamp/)
  assert.match(await briefCheck(spawn('Role: Programmer · Kit: setup · Size: S\nFix it.'), root), /^Brief fill: Model[^\n]*\nBrief repair \(no block\): the brief lacks[^\n]*Plan[^\n]*Acceptance[^\n]*first checklist line/m, 'M50: at size S everything follows from the stamp, so nothing blocks')
  const bad = await briefCheck(spawn('Role: Designer · Kit: content · Size: M\nFix it.'), root)
  assert.match(bad, /^Brief check[\s\S]*Kit: content is no kit/, 'M50: one refusal lists every judgment gap at once')
  const sizeM = await briefCheck(spawn('Role: Programmer · Kit: setup · Size: M\nFix it.'), root)
  assert.match(sizeM, /^Brief check[\s\S]*Item is missing[\s\S]*Plan is missing[\s\S]*Acceptance is missing[\s\S]*Role: Programmer · Kit: <kit>[\s\S]*Item: <issue #n, M<n> or new>/, 'at size M the three decisions and the role template')
  assert.doesNotMatch(sizeM.split('\n')[0], /Model|Skills|Start|Threads|Stop when/, 'what follows from the stamp is never in the refusal')
  assert.equal(await briefCheck('Role: Designer · Kit: content · Size: S', root), '', 'only the spawn wake')
  assert.match(await briefCheck(JSON.stringify(spawn(`Role: Programmer (debug) · Kit: setup · Size: M${FULL}`)), root), /^Title check/, 'an escaped wake, a role with a note')
  assert.equal(await briefCheck(spawn(`Role: Programmer · Kit: setup · Size: S${FULL}\nDone when: <b>x</b> and a < b`), root), '', 'other tags stay')
  const out = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: spawn('Make a bee video.'), cwd: root, session_id: 'bc1' }), encoding: 'utf8' }).stdout
  assert.match(JSON.parse(out).hookSpecificOutput.additionalContext, /^Brief check/)
})

// Issue #335: the relay and the first wake queue together, so the hook fires once, on the wake that has no spawn marker.
test('rule guard: the spawn brief is checked from the transcript when the prompt that fires the hook is not the spawn one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rg-spawn-'))
  try {
    const entry = (text, type = 'user') => JSON.stringify({ type, message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] } })
    const wake = '<wake reason="spawn"><message>You are a Thread Session created by this project.</message></wake>'
    const relay = (brief) => `<relay from="coordinator" reason="spawn"><note>${brief}</note></relay>`
    const mention = '<wake reason="mention"><message>hi</message></wake>'
    const run = (lines, session) => {
      const transcript = join(dir, `${session}.jsonl`)
      writeFileSync(transcript, lines.join('\n'))
      return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: mention, cwd: root, session_id: session, transcript_path: transcript }), encoding: 'utf8' }).stdout
    }
    const id = (name) => `${name}-${process.pid}`
    const bad = [entry(wake), entry(relay('Make a bee video.')), entry(mention)]
    assert.match(JSON.parse(run(bad, id('bc335'))).hookSpecificOutput.additionalContext, /^Brief check[\s\S]*no `Role: · Kit: · Size:` stamp/)
    assert.doesNotMatch(run(bad, id('bc335')), /Brief check/, 'once per session')
    assert.doesNotMatch(run([entry(wake), entry(relay(`Role: Programmer · Kit: setup · Size: S${FULL}`)), entry(mention)], id('bc335ok')), /Brief check/, 'a good brief passes, the bare spawn wake is not the brief')
    assert.doesNotMatch(run([entry('see this: <wake reason="spawn">Make a bee video.</wake>'), entry('x', 'assistant'), 'not json reason="spawn"'], id('bc335q')), /Brief check/, 'a chat that only quotes a spawn is no thread')
    assert.doesNotMatch(run([entry(`<wake reason="mention"><message>${relay('Make a bee video.')}</message></wake>`)], id('bc335w')), /Brief check/, 'a wake that quotes another thread\'s spawn relay is no thread')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// The repeats audit 2026-10-27 (history/docs/research/2026-10-27-repeats.md): what yskills had to say most, as checks.
test('rule guard: replies that ask for an Allow, post Done: without proof or claim nothing is open', async () => {
  const { decide, replyRule } = await import('../global/rule-guard.mjs')
  const post = (text, extra = {}) => decide('mcp__hearthbot__post_message', { text, ...extra }, {}, [], extra.board ?? null)
  assert.match(post('Tap Allow in the thread so I can merge.') ?? '', /Hard rules/)
  assert.match(post('Soll ich das mergen?') ?? '', /Hard rules/)
  assert.equal(post('Shall I go ahead with the live Stripe key? It costs real money.'), null, 'ask-first items may ask')
  assert.match(post('Done: the guard is merged.') ?? '', /proof/)
  assert.equal(post('Done: merged, https://github.com/yverse-studio/claude-setup/pull/1'), null)
  assert.equal(post('Done: see the screenshots', { attached_outputs: [{ kind: 'file', ref: '/mnt/project-files/a.png' }] }), null)
  const board = { finished: [{ id: 't1', title: 'Gate: x', state: 'done' }], blocked: [], told: new Set() }
  assert.match(post('Alles fertig, keine Blocker.', { board }) ?? '', /Gate: x/)
  assert.equal(post('Alles fertig, keine Blocker.', { board: { finished: [], blocked: [], told: new Set() } }), null)
  assert.equal(replyRule('PR is up, the gate runs now.'), null)
})

// #595 complaint 2 (gate-loop incident, row 5): yskills sees a gate PASS plus its report, not every review round.
// Only the headline (first line) counts: a round headline needs its number; a score of 4.5 or more, or a capital PASS without a fail word, passes.
test('rule guard: a post whose headline is a review or gate round without a PASS is refused', async () => {
  const { replyRule } = await import('../global/rule-guard.mjs')
  for (const text of [
    'Gate 4.2/5 (M, round 2): fail, three fixes open.', 'Review round 3 done, the Programmer fixes five points.',
    'Gate-Runde 2: 4.1, noch nicht durch.', 'Reviewer round 1 finished with 6 findings.',
    'Gate 4.2/5 (M, round 2): fail, two fixes left to pass.', 'Gate round 2: FAIL, no PASS yet.',
    'Gate 4.2/5 (M, round 2): fail\nSiehe PR https://github.com/x/y/pull/1', 'Gate 4.2/5 (M, round 2): PASS in der nächsten Runde.',
  ]) assert.match(replyRule(text) ?? '', /gate PASS/, text)
})
test('rule guard: a gate headline that passes, or is no round headline, goes through', async () => {
  const { replyRule } = await import('../global/rule-guard.mjs')
  for (const text of [
    'Gate 4.9/5 (M, round 2): PASS, https://github.com/yverse-studio/claude-setup/pull/1', 'Review round 3: PASS, merged https://github.com/x/y/pull/2',
    'Gate 5/5 (S, Runde 1): bestanden und gemerged https://github.com/x/y/pull/3', 'Gate round counter fix is merged: https://github.com/x/y/pull/4',
    'Du musst entscheiden, ob Gate-Runde 7 läuft: [Karte](#cmsg_1)', 'Need your answer on the round 4 fix plan: [card](#cmsg_2)',
    'PR is up; the gate runs now.', 'The review of the plan is done, nothing for you.',
  ]) assert.equal(replyRule(text), null, text)
})

test('team guard: an Agent call cannot run a gate agent below its file model', async () => {
  const { decide, downgraded } = await import('../global/team-guard.mjs')
  const dirs = [join(root, '.claude/agents')]
  assert.match(decide('Agent', { subagent_type: 'code-reviewer', model: 'sonnet' }, dirs).block ?? '', /runs on opus/)
  assert.equal(decide('Agent', { subagent_type: 'code-reviewer', model: 'opus' }, dirs).block, undefined)
  assert.equal(decide('Agent', { subagent_type: 'code-reviewer' }, dirs).block, undefined, 'the file model applies')
  assert.equal(decide('Agent', { subagent_type: 'build-error-resolver', model: 'opus' }, dirs).block, undefined, 'a higher tier passes')
  const fable = mkdtempSync(join(tmpdir(), 'fable-agent-')) // no agent file is on Fable since 2026-12-23; the rule still holds for one
  writeFileSync(join(fable, 'judge.md'), '---\nname: judge\nmodel: fable\n---\n')
  assert.equal(downgraded({ subagent_type: 'judge', model: 'opus' }, [fable]), null, 'Opus takes Fable when it is out of credits')
  assert.equal(downgraded({ subagent_type: 'judge', model: 'sonnet' }, [fable]), 'fable')
  assert.equal(downgraded({ subagent_type: 'architect', model: 'sonnet' }, dirs), 'opus')
  assert.equal(downgraded({ subagent_type: 'code-reviewer', model: 'sonnet', prompt: 'yskills named sonnet' }, dirs), null, 'a model yskills named')
  assert.equal(downgraded({ subagent_type: 'code-reviewer', model: 'inherit' }, dirs), null, 'no tier, nothing to compare')
  assert.equal(downgraded({ subagent_type: 'no-such-agent', model: 'haiku' }, dirs), null, 'no agent file')
  assert.equal(downgraded({ subagent_type: 'code-reviewer', model: 'claude-sonnet-x[1m]' }, dirs), 'opus', 'a full id')
  for (const a of ['code-reviewer', 'security-reviewer', 'evaluator', 'legal-reviewer', 'red-team', 'design-critic'])
    assert.equal(downgraded({ subagent_type: a, model: 'sonnet' }, dirs), 'opus', `${a} is a gate agent on Opus`)
})

test('team guard: a thread start runs its role on the tier its Roster row names', async () => {
  const { decide, wrongModel } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = (role, size) => `Role: ${role} · Kit: setup · Size: ${size}${FULL}\nPrior art: claude-setup/global guards checked -> adapt, because they exist`
  assert.ok(wrongModel(brief('Planner', 'M'), 'sonnet', teams))
  assert.equal(wrongModel(brief('Planner', 'M'), 'opus', teams), null, 'yskills 2026-12-23: the Planner thread is Opus 5.6')
  assert.ok(wrongModel(brief('Planner', 'M'), 'fable', teams), 'no Fable any more (yskills 2026-12-27)')
  assert.ok(wrongModel(brief('Programmer', 'M'), 'sonnet', teams), 'an M lead is not a Sonnet thread (yskills 2026-11-22)')
  assert.equal(wrongModel(brief('Programmer', 'M'), 'opus', teams), null, 'the M lead is Opus')
  // gate.md Rounds 2: the gate director (Opus since 2026-12-27) may run as a Designer thread (11-12: that start was refused for lack of a row).
  assert.equal(wrongModel(brief('Designer', 'S'), 'opus', teams), null, 'the gate director starts on Opus')
  assert.ok(wrongModel(brief('Designer', 'S'), 'fable', teams), 'and not on Fable')
  assert.ok(wrongModel(brief('Designer', 'S'), 'sonnet', teams), 'a Designer is never Sonnet')
  assert.match(teams, /\| Designer .*Opus \(art direction and gate director too\)/, 'the Designer row names the gate director')
  // yskills 2026-11-03: the Tester gate is Opus at every size.
  for (const size of ['S', 'M', 'L']) {
    assert.equal(wrongModel(brief('Tester', size), 'opus', teams), null, `Tester ${size} on Opus`)
    assert.ok(wrongModel(brief('Tester', size), 'sonnet', teams), `Tester ${size} never on Sonnet`)
  }
  assert.equal(wrongModel(`${brief('Programmer', 'M')}\nModel: opus, yskills named it`, 'opus', teams), null)
  assert.equal(wrongModel('Role: none · Kit: setup · Size: S', 'opus', teams), null)
  assert.match(decide('mcp__hearthbot__start_thread_session', { brief: brief('Programmer', 'M'), model: 'haiku' }, [], [], teams).block ?? '', /Roster/)
  assert.equal(decide('mcp__hearthbot__start_thread_session', { brief: brief('Programmer', 'M'), model: 'opus' }, [], [], teams).block, undefined)
})

// yskills 2026-11-10: "everything you want me to do or show with a link". An ask of him or a thread pointer needs a clickable link.
test('rule guard: an ask of yskills or a thread pointer carries a clickable link', async () => {
  const { replyRule } = await import('../global/rule-guard.mjs')
  for (const text of [
    'Antwort steht im Thread Build plane chapter (◕‿◕)', 'Du musst nur den Ordner freigeben~', 'Bitte gib den Ordner frei (｡•̀ᴗ-)✧',
    'Waiting on you: the 3 cards in the Planner thread.', 'You need to approve the folder once.', 'Ich brauch noch deine Antwort zu Karte 2.',
    'Antwort steht im Planner-Thread.', 'Kannst du den Ordner freigeben?', 'Can you approve the folder?', 'Du müsstest den Ordner freigeben.', 'Siehe PR 400.',
  ]) assert.match(replyRule(text) ?? '', /clickable link/, text)
  for (const text of [
    'Antwort steht in [Build plane chapter](#cmsg_012abc) (◕‿◕)', 'Du musst nur hier freigeben: [Project settings](#project-settings/resources)',
    'Bitte schau dir https://github.com/yverse-studio/claude-setup/pull/400 an', 'Jaa, PR ist durch ٩(◕‿◕)۶ du musst nix machen~',
    'Du musst nichts tun, der Gate läuft.', 'Thread-Board ist leer, alles gemerged.',
    'Kein Ding, du musst dich um nichts kümmern.', 'Der Fix steht auf dem Thread-Board, alles grün.', 'Siehe Prüfbericht unten, alles grün.',
  ]) assert.equal(replyRule(text), null, text)
})

// Gate review of PR 323: the ordinary replies and state lines these checks must let through, and the edges.
test('rule guard: repeats checks pass ordinary replies, honour told threads and filtered lists', async () => {
  const { replyRule, decide, threadBoard } = await import('../global/rule-guard.mjs')
  for (const text of [
    'Want me to rotate the production secret?', 'Soll ich 10 € ausgeben und das Abo kaufen?', 'Shall I send the mail to the shop?',
    'PR 12 is up; the gate runs now.', 'Fertig mit dem Plan, der Programmer baut jetzt.', 'Alles fertig hier, PR 5 läuft durch das Gate.',
    'Flex works where grid could not.', 'The old route is gone; the new one is live.',
  ]) assert.equal(replyRule(text), null, text)
  const board = { finished: [{ id: 'a', title: 'Gate: x', state: 'done' }], blocked: [], told: new Set(['a']) }
  assert.equal(replyRule('Nothing open, no blockers.', [], board), null, 'every finished thread was told')
  assert.equal(replyRule('PR is up.', [], () => { throw new Error('board read for a reply that needs none') }), null)
  const at = Date.parse('2026-10-27T01:00:00Z')
  const list = (input, sessions) => ({ name: 'mcp__hearthbot__list_threads', input, at, result: JSON.stringify({ sessions }) })
  const fresh = { thread_id: 'r', title: 'Programmer · x', state: 'review_ready', last_activity_at: '2026-10-27T00:55:00Z' }
  const stale = { ...fresh, thread_id: 's', last_activity_at: '2026-10-27T00:10:00Z' }
  const done = { thread_id: 'd', title: 'Gate: y', state: 'done' }
  assert.deepEqual(threadBoard([list({}, [fresh, stale])]).finished.map((t) => t.id), ['s'], 'review_ready counts after 30 idle minutes')
  assert.deepEqual(threadBoard([list({}, [done]), list({ state: 'working' }, [])]).finished.map((t) => t.id), ['d'], 'a filtered list is no board')
})

test('check.mjs duplicate rules: a wrapped sentence in two files is found, a pointer is not', async () => {
  const { duplicateRules } = await import('./dup-rules.mjs')
  const one = 'Intro.\n\n- A gate thread reads only the diff, the plan and the criteria and never\n  the code of other slices or old handoff files.\n'
  const two = 'Other.\n\nA gate thread reads only the diff, the plan and the criteria and never the code of\nother slices or old handoff files.\n'
  assert.equal(duplicateRules([['a.md', one], ['b.md', two]]).length, 1)
  const link = 'A gate thread reads only the diff, the plan and the criteria, as [`run.md`](run.md) step 5 says for every builder.'
  assert.equal(duplicateRules([['a.md', link], ['b.md', link]]).length, 0)
})

test('team guard: a Roster exception passes with its reason in the brief', async () => {
  const { wrongModel } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = 'Role: Social Lead · Kit: social · Size: M\nPrior art: social-team/SKILL.md checked -> adapt, because it exists'
  assert.ok(wrongModel(brief, 'opus', teams))
  assert.equal(wrongModel(`${brief}\nModel: opus (the weekly plan)`, 'opus', teams), null)
  assert.ok(wrongModel(`${brief}\nModel: haiku (cheaper)`, 'haiku', teams), 'a tier the row never names stays blocked')
})

// #650 (gate of #647): a generated brief writes the model id (`Model: <model id>`), so the row's fallback ("Opus when Fable is unavailable") must pass with its reason on that line too.
test('#650: a Reviewer on Opus passes with or without a reason on a Model line that holds a model id, and Sonnet never', async () => {
  const { wrongModel } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = 'Role: Reviewer · Kit: setup · Size: M'
  const [opus, sonnet] = ['Opus', 'Sonnet'].map((t) => teams.match(new RegExp(`${t} \\((claude-[\\w.-]+)\\)`))[1]) // the ids come from the Models line: check.mjs allows no second copy
  assert.equal(wrongModel(`${brief}\nModel: ${opus} (Fable is unavailable)`, opus, teams), null)
  assert.equal(wrongModel(`${brief}\nModel: ${opus}`, opus, teams), null, 'Opus is the Reviewer row since 2026-12-23')
  assert.ok(wrongModel(`${brief}\nModel: ${sonnet} (Fable is unavailable)`, sonnet, teams), 'a tier the row never names stays blocked')
})

// yskills 2026-10-27: "how do I enforce that you grill me".
test('rule guard: a Planner M/L grills before the plan', async () => {
  const { decide, grillMissing } = await import('../global/rule-guard.mjs')
  const post = (text) => decide('mcp__hearthbot__post_message', { text }, {})
  assert.equal(post('Fertig: PR 3 ist drin.'), null)
  const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
  const spawn = (brief) => JSON.stringify({ type: 'user', message: { content: `<wake reason="spawn">${brief}</wake>` } })
  const planner = spawn('Role: Planner · Kit: app · Size: L')
  const t = (...lines) => () => lines.join('\n')
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(planner)), true)
  assert.equal(grillMissing('mcp__github__create_pull_request', {}, t(planner)), true)
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(planner, use('mcp__hearthbot__request_decision', { question: 'x' }))), false)
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(spawn('Role: Planner · Kit: app · Size: S'))), false, 'size S skips the grill')
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(spawn('Role: Programmer · Kit: app · Size: L'))), false, 'only the Planner grills')
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(spawn('Role: Planner · Kit: app · Size: M. yskills: just do it'))), false)
  assert.equal(grillMissing('Write', { file_path: '/r/notes.md' }, t(planner)), false)
  const readDocs = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Role: Planner · Kit: app · Size: L ... just do it' }] } })
  assert.equal(grillMissing('mcp__github__create_pull_request', {}, t(spawn('Role: Programmer · Kit: app · Size: M'), readDocs)), false, 'a brief quoted in a file read is not this thread')
  assert.equal(grillMissing('Write', { file_path: '/r/PLAN.md' }, t(planner, readDocs)), true, '"just do it" in a file read does not skip the grill')
})

test('rule guard: read turns a page into plain text', async () => {
  const { pageText, privateHost } = await import('../global/rule-guard.mjs')
  for (const u of ['http://localhost:8787/', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/', 'http://[::1]/', 'http://metadata.google.internal/']) assert.ok(privateHost(u), u)
  assert.equal(privateHost('https://docs.anthropic.com/en/docs'), false)
  assert.ok(privateHost('http://localhost./'), 'a trailing dot does not hide localhost')
  const { privateIp } = await import('../global/rule-guard.mjs')
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'fec0::1']) assert.ok(privateIp(ip), ip)
  for (const ip of ['104.18.0.1', '2606:4700::1', '172.32.0.1', '::ffff:8.8.8.8']) assert.equal(privateIp(ip), false, ip)
  assert.equal(pageText('<html><head><title>t</title></head><body><script>x()</script><h1>Hooks</h1><p>Exit 2 &amp; stderr</p></body></html>'), 'Hooks\nExit 2 & stderr')
  const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'read', 'not-a-url'], { encoding: 'utf8' })
  assert.equal(r.status, 1)
})

// Blind test 2026-10-27: a fresh coordinator started a bee video and a Ren'Py story with guessed kits,
// sizes and roles, briefs of one line, and Opus. Each of those starts is blocked; the right one passes.
test('team guard: kit, size, role and brief lines are checked against TEAMS.md', async () => {
  const { decide, badTeam, missingLines, classify } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const start = (stamp, model = 'sonnet') => decide('mcp__hearthbot__start_thread', { instructions: `${stamp}${FULL}\nPrior art: video-studio/SKILL.md and storyteller checked -> adapt, because they are ours`, model }, [], [], teams).block ?? ''
  assert.match(start('Role: Designer · Kit: content · Size: S'), /no kit/)
  assert.match(start('Role: Producer · Kit: video · Size: S'), /never S/)
  assert.match(start('Role: Game Designer · Kit: story · Size: M', 'opus'), /not on the `story` kit/)
  assert.match(start('Role: Designer · Kit: video · Size: M', 'opus'), /not on the `video` kit/)
  assert.match(start('Role: Planner · Kit: setup · Size: S', 'opus'), /Planner thread runs at size M or L/)
  assert.match(start('Role: Producer · Kit: video · Size: M', 'opus'), /Roster/)
  assert.match(start('Role: Social Lead · Kit: video · Size: M'), /not on the `video` kit/)
  assert.equal(start('Role: Producer · Kit: video · Size: M'), '')
  assert.equal(start('Role: Editor · Kit: social · Size: M'), '', 'the Film team works for the Social team')
  assert.equal(start('Role: Designer · Kit: story (Ren\'Py) · Size: L', 'opus'), '', 'Designer for renders; "Game Designer" in Skipped is another role')
  assert.equal(start('Role: Programmer (debug) · Kit: setup · Size: M', 'opus'), '')
  // Test project 2026-10-27: the bee video thread was not titled `Producer · <video>`.
  const titled = (title) => decide('mcp__hearthbot__start_thread', { title, instructions: `Role: Producer · Kit: video · Size: M${FULL}\nPrior art: video-studio/SKILL.md -> adapt, because it is ours`, model: 'sonnet' }, [], [], teams).block ?? ''
  assert.match(titled('Bienen-Video'), /Producer thread is titled `Producer · <what>`/)
  assert.equal(titled('Producer · Bienen-Video'), '')
  assert.equal(decide('mcp__hearthbot__start_thread', { title: 'Fix login', instructions: `Role: Programmer · Kit: app · Size: S${FULL}`, model: 'sonnet' }, [], [], teams).block, undefined, 'size S needs no role title')
  assert.equal(decide('mcp__hearthbot__start_thread', { title: 'Fix x', instructions: `Role: none · Kit: setup · Size: S${FULL}`, model: 'sonnet' }, [], [], teams).block, undefined, 'Role: none has no title rule')
  assert.equal(badTeam('Role: Programmer · Kit: app · Size: M', ''), null, 'no TEAMS.md copy, no kit check')
  assert.equal(badTeam('Role: Marketer · Kit: game · Size: L', teams), null, 'a conditional Skipped item ("before the first playable") skips nobody outright')
  assert.equal(badTeam('Role: Content Designer · Kit: game · Size: L', teams), null)
  assert.match(badTeam('Role: Security · Kit: story · Size: L', teams) ?? '', /not on the `story` kit/)
  assert.equal(badTeam('Role: Tester · Kit: app · Size: L', teams), null)
  assert.ok(classify('Model: <id for this role>\nSkills: <role doc>').derived.some((f) => f.key === 'Model'), 'an unfilled Model placeholder does not count (derived gap since #761)')
  assert.ok(!classify('Done when:\n  node --test passes').recoverable.some((f) => f.key === 'Done when'), 'the value may start on the next line')
  assert.deepEqual(missingLines('Role: Producer · Kit: video · Size: M\nMake a bee video.'), ['Item: (#n of its issue, M<n> from PLAN.json, or new)', 'Plan: (the plan file, issue or card this thread builds; an M or L builder names one that exists)', 'Acceptance: (what counts as accepted)'])
  assert.deepEqual(classify(`Role: Planner · Kit: setup · Size: M${FULL}\nDone when: SOTA research on plan tracking is summarized`).recoverable.map((f) => f.key), ['Researcher'], 'a research task names its Researcher (recoverable since #761)')
  assert.deepEqual(missingLines(`Role: Planner · Kit: setup · Size: M${FULL}\nDone when: research on best practice summarized\nResearcher: general-purpose, sonnet`), [])
  assert.deepEqual(missingLines(`Role: Programmer · Kit: app · Size: S${FULL}\nFollow best practices for tests.`), [], 'an order to follow best practice is no research ask')
  assert.deepEqual(missingLines(`Role: Researcher · Kit: app · Size: M${FULL}\nFind the SOTA for offline sync.`), [], 'the Researcher itself names none')
  assert.deepEqual(missingLines(`Role: Programmer · Kit: app · Size: S${FULL}\nShortest reply. No extra subagents, research, screenshots or re-reads.`), [], 'the brief block itself is no research ask')
  assert.deepEqual(missingLines('Done when: <a check>. Stop when: <budget>'), ['Item: (#n of its issue, M<n> from PLAN.json, or new)', 'Plan: (the plan file, issue or card this thread builds; an M or L builder names one that exists)', 'Acceptance: (what counts as accepted)'], 'unfilled placeholders do not count')
})

// #761: the hook blocks only what the coordinator must decide; the rest the thread fills itself (Model, Skills, Start, Done when, Stop when, Threads),
// and a stamp written `Role · Kit · Size: Reviewer · setup · M` is read as the canonical one.
test('team guard #761: a loose stamp line passes, only judgment gaps block, the locks stay', async () => {
  const { decide, normStamp, missingLines, stamped } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const base = ['Item: M30', 'Plan: #714', 'Acceptance: node --test passes', 'Model: claude-x-1', 'Skills: roles/programmer.md', 'Done when: node --test passes', 'Stop when: two rounds',
    'Start: read MEMORY.md first', 'Threads: list_threads checked, none open on this topic', 'Gate: Reviewer · x before owner', 'Prior art: none, because a test brief']
  const without = (...keys) => base.filter((l) => !keys.some((k) => l.startsWith(`${k}:`)))
  const dec = (stamp, lines, { role = 'Reviewer', model = 'opus' } = {}) => decide('mcp__hearthbot__start_thread', { title: `${role} · x`, instructions: [stamp, ...lines].join('\n'), model }, [], [], teams).block ?? ''
  // (a) the loose stamp line
  assert.equal(dec('Role: Reviewer · Kit: setup · Size: M', base), '', 'fixture: the canonical stamp passes')
  assert.equal(dec('Role · Kit · Size: Reviewer · setup · M', base), '', 'the loose stamp passes')
  assert.equal(dec('Role | Kit | Size: Reviewer | setup | M', base), '', 'with | as the separator too')
  assert.match(dec('Role · Kit · Size: Reviewer · nonsense · M', base), /no kit/, 'an unknown kit in the loose line is still refused')
  assert.equal(normStamp('Role · Kit · Size: Reviewer · setup · M\nrest'), 'Role: Reviewer · Kit: setup · Size: M\nrest')
  assert.equal(normStamp('Role: Reviewer · Kit: setup · Size: M\nRole · Kit · Size: A · b · M'), 'Role: Reviewer · Kit: setup · Size: M\nRole · Kit · Size: A · b · M', 'a canonical stamp leaves the text alone')
  assert.ok(stamped('Role · Kit · Size: Reviewer · setup · M') && !stamped('Make a bee video.'))
  // (d) (d2) recoverable and derived gaps no longer block
  assert.equal(dec('Role: Reviewer · Kit: setup · Size: M', without('Model', 'Skills', 'Start')), '', 'Model, Skills and Start are the thread\'s to fill')
  assert.equal(dec('Role: Programmer · Kit: setup · Size: M', without('Done when', 'Stop when', 'Threads').filter((l) => !l.startsWith('Acceptance')).concat('Acceptance: node --test passes'), { role: 'Programmer', model: 'opus' }), '', 'Done when, Stop when, Threads are recoverable')
   // (e) (f) (g) (h) (i) (j): what stays a block
  const game = (role, lines) => dec(`Role: ${role} · Kit: game · Size: M`, lines, { role, model: 'opus' })
  assert.match(game('Game Designer', without('Level')), /Level:/, 'a game-kit Game Designer needs Level')
  assert.match(dec('Role: Reviewer · Kit: nonsense · Size: M', base), /no kit/, 'Kit: nonsense')
  const sheetLines = ['Target image: lib/characters/CH_x/approval/A.png', 'Source: lib/characters/CH_x/source/A.blend', 'Level: n/a fixture, this slice changes no level']
  assert.match(game('Programmer', [...base, ...sheetLines]), /Sheet:/, 'a game Programmer needs Sheet')
  for (const key of ['Item', 'Plan']) assert.match(dec('Role: Programmer · Kit: setup · Size: M', without(key), { role: 'Programmer', model: 'opus' }), new RegExp(`${key}:`), `size M needs ${key}`)
  assert.match(dec('Role: Programmer · Kit: setup · Size: M', without('Acceptance', 'Done when'), { role: 'Programmer', model: 'opus' }), /Acceptance:/, 'Acceptance or Done when')
  assert.match(dec('Role: Programmer · Kit: setup · Size: M', without('Prior art'), { role: 'Programmer', model: 'opus' }), /Prior art:/, 'Prior art stays')
  assert.match(dec('Role: Programmer · Kit: setup · Size: L', base, { role: 'Programmer', model: 'opus' }), /Tester:/, 'size L Programmer needs Tester')
})

// #761 follow-up: rule-guard's own readers (role card, skill list, start log row) read the loose stamp too; both normStamp copies are one function.
test('team guard #761: rule-guard holds the same normStamp, and roleOf, roleContext, wanted and countStart read a loose stamp', async () => {
  const tg = await import('../global/team-guard.mjs')
  const rg = await import('../global/rule-guard.mjs')
  assert.equal(typeof rg.normStamp, 'function', 'rule-guard exports normStamp')
  assert.equal(tg.normStamp.toString(), rg.normStamp.toString())
  const loose = (sep) => `Role ${sep} Kit ${sep} Size: Reviewer ${sep} setup ${sep} M`
  for (const text of [`${loose('·')}\nrest`, `${loose('|')}\nrest`, `${loose('/')}\nrest`, `${loose(',')}\nrest`, `> ${loose('·')}`, `**Role** · Kit · Size: **Reviewer** · setup · M`, '`Role · Kit · Size: Reviewer · setup · M`',
    'Role · Kit · Size: Reviewer · setup · m', 'Role: Reviewer · Kit: setup · Size: M\nRole · Kit · Size: A · b · L', 'Make a bee video.', '<note>Role · Kit · Size: Tester · web · L</note>', 'Role: Programmer\n> Role | Kit | Size: Reviewer | setup | M', '**Role** · Kit · Size: **Reviewer** · setup · M', 'Role · Kit · Size: Reviewer · app · s · L', 'Role · Kit · Size: Game Designer/Lead · game · M',
    'Role · Kit · Size: Reviewer · setup · Medium', 'Role: Reviewer\nThe Kit: is named in prose only.']) {
    assert.equal(rg.normStamp(text), tg.normStamp(text), JSON.stringify(text))
  }
  assert.equal(rg.normStamp('> Role | Kit | Size: Tester | web | l\nx'), '> Role: Tester · Kit: web · Size: L\nx')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const bare = 'Role · Kit · Size: Reviewer · setup · M\nCheck it.'
  const canon = rg.roleOf('Role: Reviewer · Kit: setup · Size: M\nCheck it.', teams)
  assert.ok(canon?.row && canon.name === 'Reviewer')
  assert.deepEqual(rg.roleOf(bare, teams), canon, 'bare')
  assert.deepEqual(rg.roleOf(`<wake reason="spawn"><relay><note>${bare}</note></relay></wake>`, teams), canon, 'inside the wrapper')
  // the role card names the Reviewer playbook
  const session = `loose761${process.pid}`
  const once = join(tmpdir(), `claude-setup-role-${session}`)
  try {
    const card = await rg.roleContext(`<wake reason="spawn"><relay><note>${bare}</note></relay></wake>`, root, session)
    assert.match(card, /you are the Reviewer of this task/)
    assert.ok(canon.path && card.includes(canon.path), 'it names the Reviewer playbook')
  } finally { rmSync(once, { force: true }) }
  // the skill list resolves the kit
  const playbook = readFileSync(join(root, '.claude/skills/operator/roles/researcher.md'), 'utf8')
  const want = rg.wanted(root, playbook, 'Role: Researcher · Kit: setup · Size: M')
  assert.ok(want.length > 0)
  assert.deepEqual(rg.wanted(root, playbook, 'Role · Kit · Size: Researcher · setup · M'), want)
  assert.deepEqual(rg.wanted(root, playbook, '<relay><note>Role | Kit | Size: Researcher | setup | M</note></relay>'), want)
  // the start log row
  const out = mkdtempSync(join(tmpdir(), 'brief-log-761-'))
  process.env.CLAUDE_SETUP_PROJECT_FILES = out
  try {
    await rg.countStart({ session: '00000000-0000-4000-8000-000000000761', brief: '<wake reason="spawn"><project id="c" name="P" type="project">Role · Kit · Size: Reviewer · setup · M\n</project></wake>', checkNow: '', modelNote: '', guard: '', card: '' })
    const dir = join(out, 'claude-setup', 'brief-log')
    const row = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'))
    assert.deepEqual([row.role, row.kit, row.size], ['Reviewer', 'setup', 'M'])
  } finally { delete process.env.CLAUDE_SETUP_PROJECT_FILES; rmSync(out, { recursive: true, force: true }) }
})

// #761 gate fix: Acceptance blocks at M and L as on main, also when Done when is there; size S starts with a stamp, Model, Prior art and a task.
test('team guard #761: Acceptance still blocks at size M and L next to a filled Done when; size S needs only stamp, Model, Prior art and the task', async () => {
  const { decide } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const base = ['Item: M30', 'Plan: #714', 'Acceptance: node --test passes', 'Model: claude-x-1', 'Skills: roles/programmer.md', 'Done when: node --test passes', 'Stop when: two rounds',
    'Start: read MEMORY.md first', 'Threads: list_threads checked, none open on this topic', 'Gate: Reviewer · x before owner', 'Prior art: none, because a test brief']
  const dec = (size, lines, model) => decide('mcp__hearthbot__start_thread', { title: 'Programmer · x', instructions: [`Role: Programmer · Kit: setup · Size: ${size}`, ...lines].join('\n'), model }, [], [], teams).block ?? ''
  const noAcc = base.filter((l) => !l.startsWith('Acceptance:'))
  assert.equal(dec('M', base, 'opus'), '', 'fixture passes')
  assert.match(dec('M', noAcc, 'opus'), /Acceptance:/, 'no Acceptance line at M, Done when filled')
  assert.match(dec('M', [...noAcc, 'Acceptance: <what counts as accepted>'], 'opus'), /Acceptance:/, 'placeholder at M')
  assert.equal(dec('L', [...base, 'Tester: Tester · app'], 'opus'), '', 'size L fixture passes')
  assert.match(dec('L', [...noAcc, 'Tester: Tester · app'], 'opus'), /Acceptance:/, 'no Acceptance at L')
  // size S: no Item, Plan or Acceptance needed
  const small = ['Model: claude-x-1', 'Prior art: none, because a test brief', 'Fix the typo in the README.']
  assert.equal(dec('S', small, 'sonnet'), '', 'size S starts')
  assert.match(decide('mcp__hearthbot__start_thread', { title: 'Programmer · x', instructions: ['Role: Programmer · Kit: nonsense · Size: S', ...small].join('\n'), model: 'sonnet' }, [], [], teams).block ?? '', /no kit/, 'Kit: nonsense is refused at S')
})

// Luna (yskills 2026-10-27): the persona text carries the voice; no hook refuses a reply for a missing kaomoji any more (#878, a tone preference).
test('rule guard: the persona line is built from the Character Card', async () => {
  const { persona } = await import('../global/rule-guard.mjs')
  const line = persona(root)
  assert.match(line, /is Luna: 20, cute e-girl[\s\S]*games and anime[\s\S]*Voice: yskills: ist der PR durch\? Luna: [\s\S]*Tone only/, 'built from the Character Card V2 in config/persona.json')
  assert.ok(line.length < 1400, 'small enough for every turn')
  assert.doesNotMatch(line, /\{\{|<START>/, 'card tokens are filled in')
  assert.match(persona('/no/such/dir'), /is Luna: 20, cute e-girl/, 'no file: the fallback')
})

// #755: the full persona text once per session, a short reminder after it, the full text again after a compaction.
test('persona: full text first, a short reminder after, full again after a compaction', async () => {
  const { persona, personaShort, personaFor, personaReset } = await import('../global/rule-guard.mjs')
  const id = `p755-${process.pid}-${Date.now()}`
  const a = `${id}a`, b = `${id}b`
  try {
    const full = persona(root)
    assert.equal(personaFor(root, a), full, 'first prompt: the full text')
    const short = personaFor(root, a)
    assert.equal(short, personaShort(root), 'second prompt: the short form')
    assert.ok(short.length < 300, `short form under 300 chars, is ${short.length}`)
    assert.match(short, /Luna/)
    assert.match(short, /kaomoji/)
    assert.match(short, /German/)
    assert.equal(personaFor(root, a), short, 'third prompt: still short')
    assert.equal(personaFor(root, b), full, 'a different session: the full text')
    personaReset(a)
    assert.equal(personaFor(root, a), full, 'after a compaction: the full text again')
    assert.equal(personaFor(root, a), short, 'and short after that')
    assert.equal(personaFor(root, undefined), full, 'no session id: fail open to the full text')
  } finally { personaReset(a); personaReset(b) }
})

test('config/persona.json is valid JSON with at least five example chats', () => {
  const card = JSON.parse(readFileSync(join(root, 'config', 'persona.json'), 'utf8'))
  assert.equal(card.spec, 'chara_card_v2')
  assert.ok(card.data.mes_example.split('<START>').length > 5, 'five or more examples')
  assert.ok(!/\b(cock|cunt|pussy|nackt)\b/i.test(card.data.mes_example), 'public file stays mild')
})

test('rule guard: a PR in a repo with a PROGRESS.md warns when ## Jetzt is missing or untouched, never blocks', async () => {
  const { jetztWarning } = await import('../global/rule-guard.mjs')
  const sh = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' })
  const repo = mkdtempSync(join(tmpdir(), 'jetzt-'))
  try {
    sh(repo, 'init', '-q', '-b', 'main')
    sh(repo, 'config', 'user.email', 't@t'); sh(repo, 'config', 'user.name', 't')
    sh(repo, 'remote', 'add', 'origin', 'https://github.com/yverse-studio/yland.git')
    const commit = (m) => { sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', m) }
    const pr = { owner: 'yverse-studio', repo: 'yland', head: 'claude/x', base: 'main' }
    writeFileSync(join(repo, 'a.txt'), '1'); commit('chore: a')
    assert.equal(jetztWarning('mcp__github__create_pull_request', pr, repo), null, 'no PROGRESS.md: nothing to keep')
    writeFileSync(join(repo, 'PROGRESS.md'), '# Progress\n'); commit('docs: progress')
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    sh(repo, 'checkout', '-q', '-b', 'claude/x')
    writeFileSync(join(repo, 'a.txt'), '2'); commit('fix: a')
    assert.match(jetztWarning('mcp__github__create_pull_request', pr, repo), /no `## Jetzt` block/)
    assert.equal(jetztWarning('mcp__github__update_pull_request', pr, repo), null, 'only a new PR')
    assert.equal(jetztWarning('mcp__github__create_pull_request', { ...pr, repo: 'other' }, repo), null, 'another repo than cwd')
    assert.equal(jetztWarning('mcp__github__create_pull_request', { ...pr, repo: 'yl' }, repo), null, 'a repo whose name is only a suffix')
    writeFileSync(join(repo, 'PROGRESS.md'), '# Progress\n\n## Jetzt\nZiel: x\nOffen:\n- a\nWartet auf dich:\n- nichts\nStand: 2026-10-27\n'); commit('docs: jetzt')
    assert.equal(jetztWarning('mcp__github__create_pull_request', pr, repo), null, 'PROGRESS.md changed in the PR')
    writeFileSync(join(repo, 'a.txt'), '3'); commit('fix: b')
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD~2')
    assert.equal(jetztWarning('mcp__github__create_pull_request', pr, repo), null, 'still in the diff against base')
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1')
    assert.match(jetztWarning('mcp__github__create_pull_request', pr, repo), /leaves PROGRESS.md untouched/)
  } finally { rmSync(repo, { recursive: true, force: true }) }
})

// yskills 2026-11-03: the Blender workflow tips are enforced so no progress is lost (one Blender slot, bl_server.py).
test('rule guard: no second headless Blender while bl_server.py runs', async () => {
  const { blenderStart, blenderServerBusy } = await import('../global/rule-guard.mjs')
  const starts = ['blender -b x.blend', '"/c/Program Files/Blender Foundation/Blender 5.1/blender.exe" -b --python a.py', '& "C:\\Program Files\\Blender Foundation\\Blender 5.1\\blender.exe" --background f.blend', 'cd /x && blender.exe -b f.blend', '$BL -b f.blend', '%BL% -b --python j.py', 'Start-Process -FilePath "C:\\B\\blender.exe" -ArgumentList \'-b f.blend\'', 'nohup blender -b f.blend > log 2>&1 &'] // path-lint: fixture
  for (const c of starts) assert.ok(blenderStart(c), c)
  for (const c of ['python scripts/blender/pose_precheck.py', 'ls tools/blender/', 'grep -i blender log.txt', 'echo "blender-5.1"', 'git commit -m "fix: blender pose"']) assert.equal(blenderStart(c), null, c)
  const server = '"C:/Program Files/Blender Foundation/Blender 5.1/blender.exe" -b --factory-startup --python C:/x/qa/bl_server.py -- C:/x/bl_jobs' // path-lint: fixture
  const busy = (command, procs = `node.exe\n${server}`, tool = 'Bash') => blenderServerBusy(tool, { command }, procs)
  assert.match(busy('blender -b f.blend --python render.py') ?? '', /bl_server\.py läuft.*bl_jobs.*submit_strip\.sh.*NIGHT-CHAIN\.md.*Persistent Blender/s)
  assert.match(busy('& "C:\\B\\blender.exe" --background f.blend', undefined, 'PowerShell') ?? '', /bl_server/, 'PowerShell too')
  assert.equal(busy('blender -b f.blend', 'node.exe\nbash -c "grep bl_server.py x"'), null, 'no bl_server running')
  assert.equal(busy(server), null, 'the command that starts bl_server.py itself')
  assert.equal(busy('blender f.blend'), null, 'not headless')
  assert.equal(busy('blender --version'), null)
  assert.equal(blenderServerBusy('Write', { command: 'blender -b' }, server), null)
  let listed = 0
  blenderServerBusy('Bash', { command: 'git status' }, () => { listed++; return server })
  assert.equal(listed, 0, 'processes are listed only for a headless Blender start')

  const read = (file_path) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: file_path, name: 'Read', input: { file_path } }] } })
  process.env.STUDIO_ROOT ??= join(tmpdir(), 'studio-root-test') // the resolver has no default root
  const plan = read(studioPath('companyxy', 'ch01', 'NACHT-FIX-PLAN.md'))
  const animator = read(studioPath('repos', 'claude-setup', '.claude', 'skills', 'operator', 'roles', 'animator.md'))
  const dir = mkdtempSync(join(tmpdir(), 'blender-guard-'))
  rmSync(join(tmpdir(), 'claude-setup-guardlog-s1.jsonl'), { force: true }) // #729: the fixed session id keeps its guard log in tmpdir between runs
  try {
    const t = join(dir, 's1.jsonl')
    mkdirSync(join(dir, 's1', 'subagents'), { recursive: true })
    const run = (command, transcript, procs = '', agent_id) => {
      writeFileSync(t, transcript)
      return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: 's1', transcript_path: t, agent_id, tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, CLAUDE_SETUP_PROCS: procs, CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
    }
    assert.equal(run('node scripts/laptop-job.mjs --no-progress t -- blender -b f.blend', `${plan}\n${animator}`).status, 0)
    assert.equal(run('blender -b f.blend', `${plan}\n${animator}`, server).status, 2, 'bl_server.py runs')
    assert.match(run('blender -b f.blend', `${plan}\n${animator}`).stderr, /laptop-job\.mjs/, 'plain headless start on the laptop: refused, the runner named (#607)')
    assert.equal(run('git status', '', server).status, 0)
    writeFileSync(join(dir, 's1', 'subagents', 'agent-a1.jsonl'), `${plan}\n${animator}`)
    assert.equal(run('node scripts/laptop-job.mjs --no-progress t -- blender -b f.blend', '', '', 'a1').status, 0, "a subagent's own reads count")
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// #607 (GameDev 2026-11-14): the slot lock and the RAM claim exist in scripts/laptop-job.mjs but nothing refused a headless start beside them. Plan: workflow-fable/2026-11-15-plan-607-blender-runner.md (T1 to T11).
test('rule guard: on the laptop a headless Blender start outside laptop-job.mjs is refused (#607)', async () => {
  const { blenderOutsideRunner } = await import('../global/rule-guard.mjs')
  const L = { STUDIO_ROOT: 'C:/Studio' } // path-lint: fixture
  const r = (command, env = L, tool = 'Bash') => blenderOutsideRunner(tool, { command }, env)
  assert.match(r('blender -b x.blend -a') ?? '', /laptop-job\.mjs" --name <job> .* -- blender -b x\.blend -a /)
  assert.match(r('blender -b x.blend -a') ?? '', /_claude\/_queue\/jobs/)
  assert.equal(r('node scripts/laptop-job.mjs --name r --progress-file p -- blender -b x.blend -a'), null, 'wrapped')
  assert.equal(r('blender --version'), null)
  assert.equal(r('blender -b x.blend -a', {}), null, 'cloud: no STUDIO_ROOT')
  assert.match(r('& "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background f.blend --python r.py', L, 'PowerShell') ?? '', /Blender 5\.2.blender\.exe/) // path-lint: fixture
  const mixed = r('node scripts/laptop-job.mjs --name a --no-progress x -- blender -b a.blend -f 1; blender -b b.blend -a') ?? ''
  assert.match(mixed, /b\.blend/)
  assert.doesNotMatch(mixed, /a\.blend/, 'only the unwrapped part is named')
  assert.equal(r('blender -b --factory-startup --python C:/x/qa/bl_server.py -- C:/x/bl_jobs'), null, 'the persistent server') // path-lint: fixture
  for (const c of ['blender x.blend', 'blender --command extension list', 'grep -rn "blender -b" docs', 'git commit -m "fix: blender -b render"', 'node scripts/render-queue.mjs C:/Studio/_claude/_queue']) assert.equal(r(c), null, c) // path-lint: fixture
  assert.equal(r('cat > run.sh <<EOF\nblender -b x.blend -a\nEOF'), null, 'a heredoc body is text')
  for (const c of ['$BL -b f.blend -P r.py', 'timeout 600 blender -b f.blend -a']) assert.ok(r(c), c)
  assert.equal(r('blender -b x.blend', L, 'Write'), null, 'not a shell tool')
})

// yskills 2026-11-03: the Animator handed off every ~30 min at 350k on a 1M model; the guard warns at 250k (work leaner), backstop at 700k (check the handoff triggers).
test('context guard: silent below 250k, warns at 250k, backstop at 700k', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctx-guard-'))
  try {
    const run = (tokens, id) => {
      const path = join(dir, `${id}.jsonl`)
      writeFileSync(path, `${JSON.stringify({ message: { usage: { input_tokens: 1, cache_read_input_tokens: tokens - 1 } } })}\n`)
      const r = spawnSync(process.execPath, [join(root, 'global/context-guard.mjs')], { input: JSON.stringify({ session_id: `t${id}${process.pid}`, transcript_path: path }), encoding: 'utf8', timeout: 5000 })
      rmSync(join(tmpdir(), `claude-context-guard-t${id}${process.pid}.json`), { force: true })
      return r.stdout
    }
    assert.equal(run(200_000, 'a'), '', 'below the warn point stays silent')
    assert.match(run(400_000, 'b'), /Batch independent calls/)
    assert.doesNotMatch(run(620_000, 'd'), /handoff triggers/, 'the old hand-off point is below the backstop (yskills 2026-11-03)')
    assert.match(run(720_000, 'c'), /handoff triggers/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// yskills 2026-11-03: no purchase without his explicit OK.
test('rule guard: checkout and cart pages are blocked, docs and his own test app pass', async () => {
  const { purchaseUrl, decide } = await import('../global/rule-guard.mjs')
  for (const url of ['https://shop.example.com/checkout?x=cs_test_1', 'https://8.8.8.8/checkout', 'https://www.amazon.de/gp/cart/view.html', 'https://shop.example.com/checkout', 'https://checkout.stripe.com/c/pay/cs_live_a1', 'https://buy.stripe.com/abc', 'https://store.steampowered.com/buy/123', 'https://www.paypal.com/checkoutnow?token=x'])
    assert.equal(purchaseUrl('mcp__claude-in-chrome__navigate', { url }), url, url)
  for (const url of ['https://nuxt.com/docs/getting-started/upgrade', 'https://create.roblox.com/docs/production/monetization/in-app-purchases', 'http://localhost:8787/checkout', 'http://127.0.0.1:3000/checkout', 'https://shop.test/checkout', 'https://checkout.stripe.com/c/pay/cs_test_a1', 'https://docs.stripe.com/payments/checkout'])
    assert.equal(purchaseUrl('mcp__Claude_Browser__navigate', { url }), null, url)
  assert.ok(purchaseUrl('mcp__Claude_Browser__browser_batch', { actions: [{ name: 'navigate', input: { url: 'https://x.com/cart' } }] }))
  assert.ok(purchaseUrl('Bash', { command: 'curl -X POST https://api.shop.com/v1/purchase' }))
  assert.equal(purchaseUrl('Read', { file_path: 'https://x.com/cart' }), null, 'only browser and shell steps')
  // bypass attempts (security review 2026-11-08)
  for (const url of ['HTTPS://x.com/cart', 'x.com/checkout', 'https://docs.evil.com/checkout', 'https://evil.com/checkout/cs_test_1', 'https://8.8.8.8/checkout', 'https://fd-shop.com/checkout', 'https://fe80shop.com/cart', 'https://shop.com./checkout', 'shop.com:8443/checkout', 'https://buy.stripe.com/x/cs_test_1/checkout', 'https://nuxt.com/checkout'])
    assert.ok(purchaseUrl('mcp__Claude_Browser__navigate', { url }), url)
  assert.ok(purchaseUrl('Bash', { command: 'curl -X POST shop.com/purchase' }))
  assert.equal(purchaseUrl('Bash', { command: 'curl http://127.0.0.1:8787/checkout' }), null)
  assert.match(decide('mcp__claude-in-chrome__navigate', { url: 'https://x.com/checkout' }) ?? '', /explicit OK/)
})

// yskills 2026-11-04: the coordinator runs without hooks, so the thread side checks its model pick and gate brief.
test('rule guard: a thread on the wrong model or a gate brief without gate rules does no work', async () => {
  const { briefCheck, sessionModel } = await import('../global/rule-guard.mjs')
  const wake = (brief) => `<wake reason="spawn"><relay>${brief}</relay></wake>`
  const tester = (prior) => `Role: Tester · Kit: app · Size: L${FULL.replace(/\nPrior art:.*$/, '')}\nPrior art: ${prior}`
  const withGate = tester('.claude/skills/operator/gate.md and the app kit checks -> adapt, because they are the gate')
  assert.match(await briefCheck(wake(withGate), root, 'claude-sonnet-x'), /Brief check[\s\S]*runs on sonnet, but the Tester runs on opus/)
  assert.doesNotMatch(await briefCheck(wake(withGate), root, 'claude-opus-x[1m]'), /Brief check|runs on/)
  assert.match(await briefCheck(wake(tester('none, because a test brief')), root, 'claude-opus-x'), /^Brief repair \(no block\)[\s\S]*gate\.md/, 'a gate role without gate.md in Prior art is told to read it, never locked')
  assert.doesNotMatch(await briefCheck(wake(withGate), root, null), /runs on/, 'an unknown model is not guessed')
  const line = (type, model) => JSON.stringify({ type, message: { model, content: [{ type: 'tool_use', input: { model: 'haiku' } }] } })
  assert.equal(sessionModel([line('assistant', 'claude-sonnet-x'), line('assistant', 'claude-opus-x')].join('\n'), {}), 'claude-opus-x')
  assert.equal(sessionModel(line('user', 'claude-haiku-x'), {}), null, 'only assistant entries')
})

test('rule guard: writes outside a folder\'s .layout.json are blocked', async () => {
  const { offLayout, decide } = await import('../global/rule-guard.mjs')
  const lib = mkdtempSync(join(tmpdir(), 'layout-'))
  try {
    mkdirSync(join(lib, 'references', '07_Boards'), { recursive: true })
    writeFileSync(join(lib, '.layout.json'), JSON.stringify({ why: 'one kind per folder', allow: ['README.md', 'references/**'] }))
    writeFileSync(join(lib, 'references', '.layout.json'), JSON.stringify({ why: 'boards per position', allow: ['*.md', '07_Boards/*/einzel/**', '07_Boards/*/NOTES.md'] }))
    assert.equal(offLayout(join(lib, 'README.md')), null)
    assert.equal(offLayout(join(lib, 'references', '07_Boards', 'doggy', 'einzel', 'a.png')), null)
    assert.equal(offLayout(join(lib, 'references', '07_Boards', 'doggy', 'NOTES.md')), null)
    assert.equal(offLayout(join(lib, 'fenster_v1.png'))?.rel, 'fenster_v1.png', 'no loose root files')
    assert.equal(offLayout(join(lib, 'references', '08_Kamera_Refs', 'x.png'))?.rel, '08_Kamera_Refs/x.png', 'the nearest layout applies')
    assert.equal(offLayout(join(lib, 'references', '.layout.json')), null, 'the layout itself')
    assert.equal(offLayout(join(tmpdir(), 'no-layout-here', 'x.md')), null, 'no layout, no rule')
    assert.match(decide('Write', { file_path: join(lib, 'loose.md'), content: 'x' }) ?? '', /outside the agreed folder structure/)
    writeFileSync(join(lib, '.layout.json'), '{ broken')
    assert.equal(offLayout(join(lib, 'loose.md')), null, 'a broken layout never blocks')
  } finally { rmSync(lib, { recursive: true, force: true }) }
})

test('rule guard: modelCheck compares the model the brief or yskills wants with the one running', async () => {
  const { modelCheck } = await import('../global/rule-guard.mjs')
  const run = (model) => JSON.stringify({ type: 'assistant', message: { model, content: [] } })
  const brief = (m, cited = '') => `<wake reason="spawn"><relay>${cited ? `<cited author="user">${cited}</cited>` : ''}Role: Programmer · Kit: setup · Size: S\nModel: ${m}\n</relay></wake>`
  assert.match(modelCheck(brief(['claude', 'fable', '5-1'].join('-')), run(['claude', 'sonnet', '5-5'].join('-'))), /^Model check \(docs\/TEAMS.md, Spawn rule 4\):[\s\S]*fable[\s\S]*sonnet[\s\S]*message_coordinator/)
  assert.match(modelCheck(brief('default', 'bitte ein Fable-Thread'), run(['claude', 'sonnet', '5-5'].join('-'))), /^Model check/)
  assert.equal(modelCheck(brief('sonnet'), run(['claude', 'sonnet', '5-5'].join('-'))), '')
  assert.equal(modelCheck(brief('default'), run(['claude', 'sonnet', '5-5'].join('-'))), '', 'no model wanted')
  assert.equal(modelCheck(brief('fable'), ''), '', 'no running model known yet')
})

// Skill ideas become PRs through new-skill, never a saved propose_skills card (an account skill: no PR, no gate, loads in every thread).
test('rule guard: propose_skills is refused and names new-skill; hook matchers see the tool', async () => {
  const { proposeSkillsBlocked } = await import('../global/rule-guard.mjs')
  for (const t of ['propose_skills', 'mcp__hearthbot__propose_skills', 'mcp__x__propose_skills']) assert.match(proposeSkillsBlocked(t) ?? '', /new-skill/, t)
  for (const t of ['Bash', 'mcp__hearthbot__post_message', 'Skill', 'propose_skills_later']) assert.equal(proposeSkillsBlocked(t), null, t)
  for (const f of ['global/hooks/hooks.json', 'install.mjs']) assert.match(readFileSync(join(root, f), 'utf8'), /\|propose_skills\|mcp__\.\*propose_skills/, `${f} matcher`)
  const run = spawnSync('node', [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ tool_name: 'propose_skills', tool_input: {} }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '' } })
  assert.equal(run.status, 2, 'the hook exits 2 for propose_skills')
  assert.match(run.stderr, /new-skill/)
})

test('rule-guard: nothing opens on his screen unless he asked', async () => {
  const { opensWindow } = await import('../global/rule-guard.mjs')
  const w = (command) => opensWindow('Bash', { command })
  const bl = '"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"' // path-lint: fixture
  for (const c of ['explorer C:\\Users\\Claude\\Documents', 'ls ; explorer', 'Start-Process notepad.exe x.txt', 'cd x; start msedge https://a.b', 'xdg-open out.png', // path-lint: fixture
    `${bl} scene.blend`, `${bl} x.blend -- -b`, '& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" https://a.b', 'Invoke-Item sheet.png', // path-lint: fixture
    'cmd /c start "" a.png', 'powershell -Command "Invoke-Item a.png"', 'node scripts/laptop-job.mjs --name r -- blender x.blend -P a.py',
    'google-chrome https://a.b', 'chrome --headless-not https://a.b', '$p = Start-Process blender -ArgumentList x.blend -PassThru', 'Get-ChildItem *.png | ForEach-Object { Start-Process $_ }',
    'if (Test-Path a.png) { explorer a.png }', 'nohup blender x.blend &', 'timeout 60 blender x.blend', 'xargs -I{} explorer {}', 'bash -c "explorer ."', 'cmd /k start a.png', 'npx -y playwright test --headed',
    'npx playwright show-report', "# it's fine\nexplorer .", 'npx playwright test --headed', 'python -m webbrowser https://a.b', 'notepad a.txt']) assert.match(w(c) ?? '', /No windows/, c)
  for (const c of ['blender -b x.blend -P a.py', `${bl} --background --python a.py`, 'blender --command extension list', 'Start-Process -WindowStyle Hidden node a.mjs',
    'node scripts/laptop-job.mjs --name r -- blender -b x.blend -P a.py', 'chrome --headless --screenshot=a.png https://a.b', 'npx playwright test', 'grep -rn blender docs', 'npm start',
    'git log --oneline 2>&1 | tail -3', 'explorer C:\\x # yskills asked', 'pip install bpy', 'rg -n "start|explorer" docs', 'git commit -m "docs; explorer opens no window"',
    'grep -rn "Start-Process" docs scripts', 'git commit -m "fix: Start-Process now hidden"', 'git commit -m "guard: block \\"cmd /c start; explorer .\\" lines"', 'time grep -rn start docs', 'timeout 60 node a.mjs', 'echo Built $(date) start of run', 'echo $((1+2)) start', 'echo ${HOME} start',
    'node a.mjs --from $(git merge-base HEAD origin/main) start', "$body = @'\nDon't open anything\nStart the server\n'@\ngh pr create --body $body", 'cat <<"END-OF-BODY" > a.md\nStart the server\nExplorer shows it\nEND-OF-BODY', 'git commit -m "$(cat <<\'EOF\'\nfix: x\n\nBlender 5.2 is pinned\nStart the server\nExplorer shows it\nEOF\n)"',
    'cat > notes.md <<EOF\nChrome stays headless now\nEOF']) assert.equal(w(c), null, c)
  assert.equal(opensWindow('Write', { file_path: 'explorer.md' }), null)
})

test('rule-guard: an Archivist thread documents, it does not file references', async () => {
  const { archivistFiles } = await import('../global/rule-guard.mjs')
  const a = (tool, input) => archivistFiles(tool, input, 'Archivist\n')
  for (const command of ['mv /mnt/project-files/uploads/a.jpg /mnt/project-files/refs/aussehen/', 'Copy-Item a.png C:\\Users\\Claude\\Documents\\reference\\06\\', 'cp a.png refs/x/', // path-lint: fixture
    'cp a.png Referenzen/', 'tar xf a.tar -C refs/', 'curl -o refs/a.png https://a.b/a.png', 'cp a.png ./refs', 'cp a.png reference-images/', 'ln -s /x/a.png refs/a.png', 'cp a.png refs/heads/x.png', 'mv a.png refs/tags/', 'cd /x && cp a.png refs/', 'cp -t refs/ a.png', 'robocopy . refs\\ a.png', 'curl -sLo refs/a.png https://x/y.png', 'curl https://x/y.png > refs/a.png', 'git mv a.png refs/a.png']) assert.match(a('Bash', { command }) ?? '', /laptop lane/, command)
  assert.match(a('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }) ?? '', /laptop lane/)
  assert.equal(a('Write', { file_path: '/mnt/project-files/refs/README.md' }), null)
  assert.equal(a('Edit', { file_path: '/mnt/project-files/PROVEN.md' }), null)
  assert.equal(a('Bash', { command: 'rm /mnt/project-files/_tmp/old.blend' }), null)
  for (const command of ['git mv docs/refs/a.md docs/refs/b.md', 'curl -sL https://raw.githubusercontent.com/o/r/refs/heads/main/scripts/a.mjs', 'curl -s https://api.github.com/repos/o/r/git/refs/heads/main',
    'git push origin refs/heads/x && cp a.py scripts/', 'tar czf /backup/refs-2026-11.tgz refs/', 'cp README.md refs', 'cp refs/a.png /backup/', 'grep -rn "cp " docs/refs/', 'grep -rln move refs/', 'rg -n "copy" refs', 'git commit -m "docs: copy the pose list to refs/"',
    'gh pr create --title "docs: move refs index" --body "cp a refs/"', 'rsync -a refs/ /mnt/backup/refs/', 'cp -r refs /mnt/backup/refs', 'ls refs/ > refs/INDEX.md']) assert.equal(a('Bash', { command }), null, command)
  assert.equal(archivistFiles('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }, 'Animator'), null)
  assert.equal(archivistFiles('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }, null), null)
})

test('rule-guard: an Archivist thread leaves approval/ alone', async () => {
  const { archivistFiles } = await import('../global/rule-guard.mjs')
  const a = (tool, input) => archivistFiles(tool, input, 'Archivist\n')
  for (const command of ['rm -rf lib/characters/CH_yumeka/approval', 'rm lib/characters/CH_yumeka/approval/A.png', 'mv lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'Remove-Item lib\\characters\\CH_otonari\\approval\\A.png', 'cd x && rm approval/B.png', 'git rm lib/characters/CH_yumeka/approval/A.png', 'git mv lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'truncate -s 0 approval/A.png', 'mv -t /tmp/x approval/A.png', 'Move-Item -Destination out\\x -Path approval\\A.png', 'rm approval/_superseded/../A.png', 'mv approval/A.png x/approval/_superseded/../']) assert.match(a('Bash', { command }) ?? '', /approval\//, command)
  assert.match(a('Write', { file_path: 'lib/characters/CH_yumeka/approval/A.png' }) ?? '', /approval\//)
  for (const command of ['cp lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'ls lib/characters/CH_yumeka/approval/', 'mv a.png lib/characters/CH_yumeka/approval/_superseded/', 'mv lib/characters/CH_yumeka/approval/A.png lib/characters/CH_yumeka/approval/_superseded/', 'rm /tmp/approvals.txt', 'mv -t x/approval/_superseded approval/A.png']) assert.equal(a('Bash', { command }), null, command)
  assert.equal(a('Edit', { file_path: 'lib/characters/CH_yumeka/approval/INDEX.md' }), null)
  assert.equal(archivistFiles('Write', { file_path: 'x/approval/A.png' }, 'Animator'), null)
})

// yskills 2026-11-12: every thread opens with a start receipt the hook builds from the transcript (role, kit, size, Skill calls, rules hash).
test('rule-guard: a thread\'s first reply carries the hook-built start receipt', async () => {
  const { threadReceipt } = await import('../global/rule-guard.mjs')
  const use = (id, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
  const res = (id, content) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } })
  const brief = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Programmer · Kit: setup · Size: S</wake>' } })
  const rules = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
  const t0 = brief
  const line0 = threadReceipt('Programmer', 'Role: Programmer · Kit: setup · Size: S', t0, rules)
  assert.match(line0, /^Thread · Programmer · setup · S · item \? · skills: none · rules #[0-9a-f]{7} · missing: none$/, 'no Item line: item ?')
  assert.ok(threadReceipt('Programmer', 'Role: Programmer · Kit: setup · Size: S', t0, rules, undefined, 'abc12345').endsWith(' · card #abc12345'), 'the receipt names the card this start left in the project folder')
  assert.doesNotMatch(line0, /card #/, 'no card folder: no card part')
  assert.match(threadReceipt('Planner', 'Role: Planner · Kit: setup · Size: M\nItem: M12', t0, rules), /^Thread · Planner · setup · M · item M12 · skills:/, 'the real brief shape and its Masterplan item')
  assert.match(threadReceipt('Planner', 'Role: Planner · Kit: setup · Size: M\nItem: new', t0, rules), /item new ·/, 'a new item')
  assert.match(threadReceipt('Programmer', 'Role: · Kit: · Size:', t0, rules), /· \? · \? · item \?/, 'template text reads as ?')
  const t1 = [t0, use('s1', 'Skill', { skill: 'ponytail' }), res('s1', 'ok')].join('\n')
  const line1 = threadReceipt('Programmer', 'Role: Programmer · Kit: setup · Size: S', t1, rules)
  assert.match(line1, /skills: ponytail /, 'a Skill call shows up in the receipt')
  assert.match(line1, /^Thread · Programmer · setup · S/, 'the line the first-call note carries')
})

// yskills 2026-11-12: design skills were not loadable in project threads and the threads only said so when asked. The plugin
// cache kept an old copy (only `publish`), so the receipt now lists what cannot load and the thread reads the file instead.
test('rule-guard: a skill that cannot load shows in the receipt and its file is read first', async () => {
  const { skillStatus, missingNote, threadReceipt, fallbackUnread, roleOf } = await import('../global/rule-guard.mjs')
  const home = mkdtempSync(join(tmpdir(), 'skills-home-'))
  try {
    const cache = join(home, '.claude', 'plugins', 'cache', 'setup-skills')
    mkdirSync(join(cache, 'skills', 'publish'), { recursive: true })
    writeFileSync(join(cache, 'skills', 'publish', 'SKILL.md'), '# publish')
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'setup-skills@x': [{ installPath: cache }] } }))
    const names = ['impeccable', 'publish', 'design-critic']
    const status = skillStatus(names, { root, home, cwd: home })
    assert.deepEqual(status.loaded, ['publish'])
    assert.equal(missingNote(status), 'missing: impeccable, design-critic (read mods/setup-skills/skills/impeccable/SKILL.md, .claude/agents/design-critic.md instead)')
    assert.equal(missingNote({ missing: [] }), 'missing: none')
    assert.match(missingNote({ missing: [{ name: 'nope', path: null }] }), /no file for nope/, 'a name with no file anywhere is still said')
    const full = join(home, 'full')
    cpSync(join(root, 'mods', 'setup-skills'), join(full, 'setup-skills'), { recursive: true })
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'setup-skills@x': [{ installPath: join(full, 'setup-skills') }] } }))
    assert.deepEqual(skillStatus(['impeccable', 'ui-review'], { root, home, cwd: home }).missing, [], 'a fresh plugin copy carries the design skills')
    assert.ok(existsSync(join(full, 'setup-skills', 'skills', 'ui-review', 'scripts', 'design-check.mjs')), 'design-check.mjs resolves from the skill folder')
    const brief = 'Role: Designer · Kit: game · Size: M'
    const line = threadReceipt('Designer', brief, '', readFileSync(join(root, 'CLAUDE.md'), 'utf8'), status)
    assert.match(line, / · missing: impeccable, design-critic \(read /, 'the receipt carries it')
    const reads = (arg) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: arg }] } })
    assert.match(fallbackUnread(status, '') ?? '', /impeccable\/SKILL\.md.*design-critic\.md/, 'unread fallback files are named')
    assert.equal(fallbackUnread(status, [reads({ file_path: '/x/mods/setup-skills/skills/impeccable/SKILL.md' }), reads({ file_path: '/x/.claude/agents/design-critic.md' })].join('\n')), null)
    assert.equal(fallbackUnread({ loaded: [], missing: [] }, ''), null, 'nothing missing, nothing to read')
    assert.equal(roleOf('Role: Designer · Kit: game', readFileSync(join(root, 'docs/TEAMS.md'), 'utf8'))?.name, 'Designer')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('rule-guard: the hook blocks a first reply until the fallback files are read, and says so when there is no checkout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'receipt-skills-'))
  const id = `sk${process.pid}`
  const rolefile = join(tmpdir(), `claude-setup-role-${id}`)
  try {
    writeFileSync(rolefile, 'Designer')
    symlinkSync(root, join(dir, 'claude-setup')) // the thread runs outside the checkout, as a project thread does
    const spawned = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Designer · Kit: game · Size: M</wake>' } })
    const run = (transcript, text = 'Hi (◕‿◕)') => { writeFileSync(join(dir, 't.jsonl'), transcript); return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: dir, session_id: id, transcript_path: join(dir, 't.jsonl'), tool_name: 'mcp__hearthbot__post_message', tool_input: { text } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }) }
    const blocked = run(spawned)
    const receipt = blocked.stderr.match(/TEAMS\.md\): (Thread · .*)/)?.[1] ?? ''
    assert.match(receipt, /missing: /)
    const unread = run(spawned, `${receipt}\nHi (◕‿◕)`)
    assert.equal(unread.status, 2, 'the right receipt is not enough: the fallback files are read first')
    assert.match(unread.stderr, /read what stands in for it[\s\S]*impeccable\/SKILL\.md/)
    const read = (f) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `r${f.length}`, name: 'Read', input: { file_path: `/home/user/claude-setup/${f}` } }] } })
    const done = [spawned, ...['mods/setup-skills/skills/impeccable/SKILL.md', 'mods/setup-skills/skills/ui-review/SKILL.md', '.claude/agents/design-critic.md', '.claude/skills/operator/roles/designer.md'].map(read)].join('\n')
    assert.equal(run(done, `${receipt}\nHi (◕‿◕)`).status, 0, 'files read, receipt copied: the reply goes out')
    assert.equal(blocked.status, 2)
    assert.match(blocked.stderr, /missing: frontend-design, impeccable, ui-review \(read mods\/setup-skills\/skills\/impeccable\/SKILL\.md, mods\/setup-skills\/skills\/ui-review\/SKILL\.md instead; no file for frontend-design\)/, 'an empty home says what is missing, with the file to read')
    // No checkout at or above the cwd (a project thread that did not add_repo): never a false `none`.
    rmSync(join(dir, 'claude-setup'), { force: true })
    rmSync(join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`), { force: true }) // #729: this session already used its two form refusals; the bare case is a fresh session
    const bare = mkdtempSync(join(tmpdir(), 'no-setup-'))
    try {
      const out = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: bare, session_id: id, transcript_path: join(dir, 't.jsonl'), tool_name: 'mcp__hearthbot__post_message', tool_input: { text: 'Hi (◕‿◕)' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: bare } })
      assert.equal(out.status, 0, 'no receipt refusal (#875)'); assert.match(out.stdout, /missing: unknown \(no claude-setup checkout/)
    } finally { rmSync(bare, { recursive: true, force: true }) }
  } finally { rmSync(rolefile, { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

test('rule-guard: the receipt check runs only in a spawned thread', () => {
  const dir = mkdtempSync(join(tmpdir(), 'receipt-'))
  const id = `rc${process.pid}`
  const rolefile = join(tmpdir(), `claude-setup-role-${id}`)
  try {
    writeFileSync(rolefile, 'Programmer')
    const run = (transcript) => { writeFileSync(join(dir, 't.jsonl'), transcript); return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: join(dir, 't.jsonl'), tool_name: 'mcp__hearthbot__post_message', tool_input: { text: 'Hi (◕‿◕)' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }) }
      assert.equal(run(JSON.stringify({ type: 'user', message: { content: 'Role: Programmer · Kit: setup · Size: S' } })).stdout, '', 'a pasted brief in a project chat is no thread')
  } finally { rmSync(rolefile, { force: true }); rmSync(join(tmpdir(), `claude-setup-receipt-${id}`), { force: true }); rmSync(join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`), { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

// #875: the start receipt is injected, not demanded. #894: the role comes from the brief when no stamp exists yet (the form half ran first).
test('rule-guard: the first reply is not refused for a missing receipt; the line arrives as a note, fresh when a skill ran, and a second reply is never checked (#875, #894)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'receipt-inject-')), id = `ri${process.pid}`, tfile = join(dir, 't.jsonl')
  const files = [join(tmpdir(), `claude-setup-role-${id}`), join(tmpdir(), `claude-setup-receipt-${id}`), join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`), join(tmpdir(), `claude-setup-badbrief-${id}`)]
  const spawned = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Programmer · Kit: setup · Size: S</wake>' } })
  const game = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Game Designer · Kit: game · Size: M</wake>' } })
  const call = (id2, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: id2, name, input }] } })
  const result = (id2, content) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id2, content }] } })
  const run = (tool, transcript = spawned, mode = 'pre-form', text = 'Hi (◕‿◕)') => { writeFileSync(tfile, transcript); return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: tfile, tool_name: tool, tool_input: { text } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }) }
  const note = (r) => JSON.parse(r.stdout || '{}').hookSpecificOutput?.additionalContext ?? ''
  try {
    const first = run('mcp__hearthbot__update_progress_checklist')
    assert.equal(first.status, 0)
    assert.match(note(first), /start receipt[\s\S]*Thread · Programmer · setup · S[\s\S]*skills: none/, 'no stamp yet: the role comes from the brief')
    assert.equal(existsSync(files[0]), false, 'the form half stamps nothing (#894)')
    const same = run('mcp__hearthbot__post_message')
    assert.equal(same.status, 0, `the first reply is not refused: ${same.stderr}`)
    assert.doesNotMatch(note(same), /start receipt/, 'unchanged line: no second note')
    const withSkill = [spawned, call('s1', 'Skill', { skill: 'ponytail' }), result('s1', 'ok')].join('\n')
    assert.match(note(run('mcp__hearthbot__post_message', withSkill)), /skills: ponytail/, 'a Skill call after the first note gives a fresh line')
    // a second reply after a delivered first one that skipped its skills (kit game) is no first reply
    writeFileSync(files[0], 'Game Designer')
    const delivered = [game, call('p1', 'mcp__hearthbot__post_message', { text: 'skills skipped: game-3d, game-ux, because none here (◕‿◕)' }), result('p1', '{"message_id":"cmsg_1"}')].join('\n')
    assert.equal(run('mcp__hearthbot__post_message', delivered, 'pre', 'Zweite (◕‿◕)').status, 0, 'a second reply is never refused for skills or the playbook')
  } finally { for (const f of files) rmSync(f, { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

// Companyxy report 2026-11-12, point 1: almost every thread start failed the brief check one line at a time, so each
// start cost an extra round. One refusal now lists every problem and points at a fixed, tested template.
test('team guard: a bad brief is refused once with every problem and a template that itself passes', async () => {
  const { decide, missingLines, stamped, needsPriorArt, needsTester } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const bad = decide('mcp__hearthbot__start_thread', { title: 'Fix it', instructions: 'Role: Programmer · Kit: app · Size: L\nBuild the thing.', model: 'claude-x-1' }, [], [], teams).block ?? ''
  for (const part of [/Item:/, /Plan:/, /Acceptance:/, /Prior art:/, /Tester:/, /docs\/templates\/thread-brief\.md/]) assert.match(bad, part, `one refusal names ${part}`)
  for (const part of [/Threads:/, /Model:/, /Skills:/, /Done when:/, /Stop when:/, /Start:/]) assert.doesNotMatch(bad, part, `the thread fills ${part} itself (#761)`)
  const tpl = readFileSync(join(root, 'docs/templates/thread-brief.md'), 'utf8')
  const block = tpl.match(/```\n([\s\S]*?)```/)?.[1] ?? ''
  assert.ok(block, 'the template has one fenced brief block')
  const filled = block.replace(/<[^>\n]+>/g, (m) => (m === '<S|M|L>' ? 'M' : /^<kit/.test(m) ? 'setup' : /^<Role/.test(m) ? 'Programmer' : /^<Reviewer thread/.test(m) ? 'Reviewer · x' : /^<sources/.test(m) ? 'obra/superpowers' : /^<PLAN\.json item/.test(m) ? 'M30' : /^<plan file/.test(m) ? '#714' : 'something concrete for this task'))
  assert.deepEqual(missingLines(filled), [], 'a filled template has every must-have line')
  assert.ok(stamped(filled) && !needsPriorArt(filled) && !needsTester(filled))
  const unfilled = missingLines(block)
  assert.ok(unfilled.length >= 3, 'the unfilled template does not pass by itself (Item, Plan, Acceptance; was >= 4 before #761)')
  assert.equal(decide('mcp__hearthbot__start_thread', { title: 'Programmer · Fix it', instructions: filled, model: 'claude-x-1' }, [], [], teams).block, undefined, 'a filled template starts the thread')
})

// Gate counter follow-up (PR #444): the one brief template carries the Round / Asset / Picture card lines the gate hook reads, so a coordinator copies them instead of finding them out from a refusal.
test('the brief template carries the Round, Asset and Picture card lines the gate hook reads', async () => {
  const { gateBrief, namesLook } = await import('../global/gate-rounds.mjs')
  const block = readFileSync(join(root, 'docs/templates/thread-brief.md'), 'utf8').match(/```\n([\s\S]*?)```/)?.[1] ?? ''
  for (const key of ['Round', 'Asset', 'Picture card']) assert.match(block, new RegExp(`^${key}: <`, 'm'), `${key} is its own line`)
  assert.ok(!namesLook(block), 'the template text itself never trips the picture note')
  const dir = mkdtempSync(join(tmpdir(), 'brief-gate-'))
  // Filled as laid out: the value and its hint swapped for the answer, the key at the start of its own line.
  const fill = (b, v) => b.replace(/^(Round|Asset|Picture card): .*$/gm, (_, k) => `${k}: ${v[k]}`)
  assert.equal(gateBrief(fill(block, { Round: '1', Asset: 'o/r#1', 'Picture card': 'none, because this builds no screen or look' }), { dir }), '', 'a template filled as laid out passes the gate check')
  assert.match(gateBrief(block, { dir }), /Round/, 'an unfilled Round line is caught, not skipped')
})

// Companyxy report 2026-11-12, point 2: a Researcher opened the Claude app's built-in browser instead of yskills' own
// Chrome on the laptop. The app browser is blocked unless the environment says yskills asked for it.
test('rule guard: the Claude app browser is blocked, Owner-Chrome and others are not', async () => {
  const { decide } = await import('../global/rule-guard.mjs')
  const app = (name, env = {}) => decide(`mcp__remote-devices__Claude_Browser__${name}`, { url: 'https://example.com' }, env)
  for (const name of ['navigate', 'tabs_create', 'browser_batch', 'preview_start']) assert.match(app(name) ?? '', /Owner-Chrome[\s\S]*claude-in-chrome/, name)
  assert.equal(app('navigate', { CLAUDE_SETUP_BROWSER: 'app' }), null, 'yskills asked for the app browser in his own words')
  assert.equal(decide('mcp__claude-in-chrome__navigate', { url: 'https://example.com' }, {}), null, 'Owner-Chrome passes')
  assert.equal(decide('mcp__plugin_playwright_playwright__browser_navigate', { url: 'https://example.com' }, {}), null, 'headless Playwright passes')
})

// Companyxy report 2026-11-12, point 8: garments were downloaded twice because nothing checked the wardrobe first.
test('rule guard: a garment download needs clothes_dupe.py on the same source earlier in the session', async () => {
  const { dupeCheckMissing } = await import('../global/rule-guard.mjs')
  const url = 'https://sketchfab.com/3d-models/school-uniform-0123456789abcdef0123456789abcdef'
  const seen = (command) => JSON.stringify({ message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } })
  const dl = { command: `curl -L -o inbox/uniform.zip "${url}/download"` }
  assert.match(dupeCheckMissing('Bash', dl, '') ?? '', /clothes_dupe\.py/)
  assert.equal(dupeCheckMissing('Bash', dl, seen(`python tools/laptop/clothes_dupe.py ${url}`)), null, 'checked first')
  assert.equal(dupeCheckMissing('Bash', { command: `python tools/laptop/clothes_dupe.py ${url} && curl -L -o x.zip ${url}` }, ''), null, 'same command, dupe check first')
  assert.match(dupeCheckMissing('Bash', dl, seen('python tools/laptop/clothes_dupe.py https://sketchfab.com/3d-models/other-ffffffffffffffffffffffffffffffff')) ?? '', /clothes_dupe/, 'another source does not count')
  assert.equal(dupeCheckMissing('Bash', { command: 'curl -L https://example.com/readme.txt -o r.txt' }, ''), null, 'not a garment source')
  assert.equal(dupeCheckMissing('Bash', { command: `git log ${url}` }, ''), null, 'not a download')
  assert.equal(dupeCheckMissing('Write', {}, ''), null)
})

// Gate review of PR 445: the first versions of these guards had false positives and a matcher gap.
test('gate fixes: no sheet demand for HUD or camera work, every app browser tool reaches the hook, dupe ids and hosts', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  const { dupeCheckMissing } = await import('../global/rule-guard.mjs')
  assert.equal(missingLines(`Role: Programmer · Kit: game · Size: M${FULL}\nFit the new character outfit`).length, 3)
  for (const f of ['install.mjs', 'global/hooks/hooks.json']) assert.match(readFileSync(join(root, f), 'utf8'), /mcp__\.\*Claude_Browser__\.\*\|/, `${f} routes every Claude_Browser tool to rule-guard`)
  const seen = (command) => JSON.stringify({ message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } })
  const uid = '0123456789abcdef0123456789abcdef'
  assert.equal(dupeCheckMissing('Bash', { command: `curl -L -o a.zip https://sketchfab.com/3d-models/school-uniform-${uid}/download` }, seen(`python clothes_dupe.py ${uid}`)), null, 'the bare id counts')
  assert.equal(dupeCheckMissing('Bash', { command: 'curl -L -o a.zip https://myprefab.com/items/1' }, ''), null, 'myprefab.com is not fab.com')
  assert.match(dupeCheckMissing('Bash', { command: 'curl -L -o a.zip https://www.fab.com/listings/0123456789abcdef-0123-4567-89ab-0123456789ab' }, '') ?? '', /clothes_dupe/)
})

test('team guard: Programmer, Animator and Character TD briefs need the Sheet line however Role and Kit are separated', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  for (const role of ['Programmer', 'Animator', 'Character TD']) {
    for (const head of [`Role: ${role} / Kit: game / Size: M`, `Role: ${role} - Kit: story - Size: M`, `Role: ${role}\nKit: game\nSize: M`]) {
      assert.ok(missingLines(`${head}${FULL}\nFit the outfit.`).some((l) => /Sheet/.test(l)), head)
    }
  }
  assert.ok(!missingLines(`Role: Programmer / Kit: setup / Size: M${FULL}`).some((l) => /Sheet/.test(l)), 'other kits need no sheet')
})

test('gate fixes: Sheet: must be a .md path, Target image: an approval/ file and Source: a path or link, "later" does not count', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  const b = (extra) => `Role: Programmer · Kit: game · Size: M${FULL}\nFit the character outfit.\n${extra}`
  assert.equal(missingLines(b('Sheet: later\nTarget image: later\nSource: later')).length, 3)
  assert.equal(missingLines(b('Sheet: characters/mira/SHEET.md\nTarget image: lib/characters/CH_x/approval/A.png\nSource: lib/characters/CH_x/source/A.blend')).length, 0)
})

test('gate fixes: a Target image as a titled Markdown link counts, and a Source card link inside the project (#cmsg_...) too; a bare # does not', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  const b = (extra) => `Role: Programmer · Kit: game · Size: M${FULL}\nFit the character outfit.\n${extra}`
  assert.equal(missingLines(b('Sheet: characters/mira/SHEET.md\nTarget image: [Mira look](lib/characters/CH_x/approval/A.png)\nSource: [Mira files](#cmsg_01D5edTu)')).length, 0)
  for (const bad of ['#later', '#cmsg_', '#cmsg']) assert.equal(missingLines(b(`Sheet: characters/mira/SHEET.md\nTarget image: lib/characters/CH_x/approval/A.png\nSource: ${bad}`)).length, 1, `${bad} is no card link`)
})

// Gate rounds 1 to 6 of PR 445 chased verbs and body words; the rule is now a plain one: no classifier.
test('team guard: every Programmer or Animator brief on a game or story kit names its cast sheet, target image and source, or declares n/a', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  const brief = (more, role = 'Programmer', kit = 'game') => `Role: ${role} · Kit: ${kit} · Size: L${FULL}\n${more}`
  const both = ['Sheet: (approved cast sheet, docs/preproduction-workflow.md)', 'Target image: (the approved image in an approval/ folder, reference/ for motion; none locked yet: lock the pick first or ask the owner one line, never guess)', 'Source: (original files of the chosen design)']
  for (const task of ['Fit the school outfit to Mira.', "Make Nova's legs longer", 'Put a hoodie on Kai', 'Make the HUD fit on 390px', 'Rig the camera dolly']) assert.deepEqual(missingLines(brief(task)), both, task)
  assert.deepEqual(missingLines(brief('Fit the school outfit to Mira.\nSheet: characters/mira/SHEET.md\nTarget image: lib/characters/CH_x/approval/A.png\nSource: lib/characters/CH_x/source/A.blend')), [])
  assert.equal(missingLines(brief('Fit the outfit.\nSheet: <path>\nTarget image: <path>\nSource: <files>')).length, 3, 'placeholders do not count')
  assert.equal(missingLines(brief('Make the HUD fit on 390px.\nSheet: n/a this is a HUD layout job, no model changes')).length, 0, 'a declared exception passes')
  assert.equal(missingLines(brief('Make the HUD.\nSheet: n/a no')).length, 3, 'a one-word reason does not')
  assert.equal(missingLines(brief('Make the HUD.\nSheet: n/a\nModel: sonnet because the role says so')).length, 3, 'a bare n/a does not borrow the next line as its reason')
  assert.equal(missingLines(brief('Make the HUD.\nPre-gate: gate/hud/PREGATE.md', 'Animator', 'story')).length, 3, 'Animator on the story kit too')
  assert.deepEqual(missingLines(brief('Fix the login page copy.', 'Programmer', 'app')), [], 'only game and story kits')
  assert.deepEqual(missingLines(brief('Write the cast sheet and body plan for Mira.', 'Planner', 'game')), [], 'the cast stage itself writes the sheet')
})

// yskills 2026-11-12 (persistent role threads, research 2026-11-12): a role thread is reused within one plan or PR,
// so a thread start while the same role has an open thread on the board must say why it is new.
const BOARD = (rows) => `<child-session-output nonce="x">{"sessions":[${rows.map(([title, state, resolved]) => `{"created_at":"2026-11-12T08:00:00Z","last_activity_at":"2026-11-12T08:10:00Z",${resolved ? '"resolved":true,' : ''}"state":"${state}","thread_id":"cmsg_${rows.findIndex((r) => r[0] === title)}","title":"${title}"}`).join(',')}],"total":${rows.length}}</child-session-output>`

const JSONL = (text, input = {}, id = 't1') => `${JSON.stringify({ message: { content: [{ type: 'tool_use', id, name: 'mcp__hearthbot__list_threads', input }] } })}\n${JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } })}\n`

test('team guard: the coordinator reuses an open role thread instead of starting a second one', async () => {
  const { decide, boardThreads, openSameRole } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const board = boardThreads(JSONL(BOARD([['Programmer · fix the login', 'working'], ['Planner · old plan', 'done', true], ['Animator · scene 1', 'review_ready'], ['Tester · PR 12', 'working']])))
  assert.deepEqual(openSameRole(board, 'Programmer'), ['Programmer · fix the login'])
  assert.deepEqual(openSameRole([{ title: 'Programmer·a', state: 'working' }, { title: 'Game Designer · x', state: 'working' }], 'Designer'), [], 'no prefix collision')
  assert.deepEqual(openSameRole([{ title: 'Programmer·a', state: 'working' }], 'Programmer'), ['Programmer·a'], 'the dot may sit tight')
  const odd = (text) => boardThreads(JSONL(text)).map((t) => t.title)
  assert.deepEqual(odd(JSON.stringify({ threads: [{ thread_id: 'a', state: 'working', title: 'Programmer · fix {x}', produced: [{ id: 1 }] }] }, null, 2)), ['Programmer · fix {x}'], 'braces, a nested array, pretty print and a threads key')
  assert.deepEqual(boardThreads(JSONL(BOARD([['Programmer · a', 'working']]), { state: 'done' })), [], 'a filtered listing is no board')
  assert.deepEqual(boardThreads(`${JSONL(BOARD([['Programmer · a', 'working']]))}${JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'r1', name: 'mcp__hearthbot__set_thread_resolved', input: { thread_id: 'cmsg_0' } }] } })}\n`), [], 'resolved since the listing')
  assert.deepEqual(openSameRole(board, 'Planner'), [], 'a resolved thread is not reusable')
  assert.deepEqual(openSameRole(board, 'Animator'), ['Animator · scene 1'], 'review_ready counts as open')
  const start = (role, extra = '', size = 'M') => decide('mcp__hearthbot__start_thread', { brief: `Role: ${role} · Kit: setup · Size: ${size}${FULL}${extra}`, title: `${role} · next slice`, model: 'claude-x-1' }, [], [], teams, '', board)
  assert.match(start('Programmer').block ?? '', /Programmer · fix the login.*message_thread/s, 'an open Programmer thread: message it instead')
  assert.deepEqual(start('Programmer', '\nReuse: none (parallel slice on other files, plan 2)'), {}, 'a stated reason lets a second one start')
  assert.match(start('Programmer', '\nReuse: none').block ?? '', /Reuse:/, 'a bare none is no reason')
  assert.deepEqual(start('Programmer', '\nReuse: none (new PR)'), {}, 'a short real reason passes (TEAMS.md names "a new plan or PR")')
  assert.match(start('Programmer', '\nReuse: none ()').block ?? '', /Reuse:/, 'empty parentheses are no reason')
  assert.match(start('Programmer').block ?? '', /list_threads again/, 'the block says to relist a stale board')
  assert.match(start('Programmer', '\nReuse: none (<why this is a new thread>)').block ?? '', /Reuse:/, 'the template placeholder is no reason')
  assert.deepEqual(start('Planner'), {}, 'no open Planner thread: start as before')
  assert.deepEqual(start('Tester', '', 'L'), {}, 'the L gate Tester is always fresh (docs/TEAMS.md, Reuse rule)')
  const withReviewer = boardThreads(JSONL(BOARD([['Reviewer · Gate PR 1', 'working']])))
  assert.deepEqual(decide('mcp__hearthbot__start_thread', { brief: `Role: Reviewer · Kit: setup · Size: M${FULL}`, title: 'Reviewer · Gate PR 2', model: 'claude-x-1' }, [], [], teams, '', withReviewer), {}, 'every reviewer is fresh (docs/TEAMS.md, Reuse rule: Always fresh)')
  assert.deepEqual(decide('mcp__hearthbot__start_thread', { brief: `Role: Programmer · Kit: setup · Size: M${FULL}`, title: 'Programmer · x', model: 'claude-x-1' }, [], [], teams, '', []), {}, 'no board read: as before')
})

test('team guard: the hook reads the last thread board of the transcript', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'team-'))
  try {
    const transcript = join(cwd, 't.jsonl')
    mkdirSync(join(cwd, 'docs'))
    cpSync(join(root, 'docs/TEAMS.md'), join(cwd, 'docs/TEAMS.md'))
    const read = `${JSON.stringify({ message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'claude-setup/CLAUDE.md docs/TEAMS.md' } }] } })}\n`
    writeFileSync(transcript, read + JSONL(BOARD([['Programmer · fix the login', 'working']])))
    const start = (extra = '') => runTeam('pre', { cwd, transcript_path: transcript, tool_name: 'mcp__hearthbot__start_thread', tool_input: { brief: `Role: Programmer · Kit: setup · Size: S${FULL}${extra}`, model: 'claude-x-1' } }, { CLAUDE_SETUP_HOME: cwd })
    assert.equal(start().status, 2)
    assert.match(start().stderr, /message_thread/)
    assert.equal(start('\nReuse: none (other plan, the old thread is long)').status, 0)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})


// 2026-11-12: a skill name as the Kit (game-3d, social-team) got the bare kit list; now the error says it is a skill.
test('team guard: a skill name as the Kit gets a hint and the valid kit list', async () => {
  const { badTeam } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const msg = badTeam('Role: Programmer · Kit: game-3d · Size: M', teams) ?? ''
  assert.match(msg, /game-3d.*is a skill: put it on the Skills: line/)
  assert.match(msg, /pick one of [\w, -]*game/, 'the valid kits are listed')
  assert.doesNotMatch(badTeam('Role: Programmer · Kit: nonsense · Size: M', teams) ?? '', /is a skill/, 'an unknown word gets no skill hint')
})

// transition rule 6 (2026-11-12): gate images and PLAN-REVIEW.md live under gate/<asset>/, only the ledger itself is protected.
test('gate folder: files under gate/<asset>/ are free to write, the ledger and grants are not', async () => {
  const { gateStep } = await import('../global/gate-rounds.mjs')
  const dir = '/tmp/ledger-x'
  const step = (tool, input) => gateStep(tool, input, { dir })
  assert.equal(step('Write', { file_path: '/mnt/project-files/gate/o_r_7/r1/front.png' }), null)
  assert.equal(step('Write', { file_path: '/mnt/project-files/gate/o_r_7/PLAN-REVIEW.md' }), null)
  assert.equal(step('Write', { file_path: `${dir}/o_r_7/r2/side.png` }), null)
  assert.match(step('Write', { file_path: '/mnt/project-files/gate/o_r_7.json' }) ?? '', /written only by gate-rounds/)
  assert.match(step('Write', { file_path: `${dir}/o_r_7.json` }) ?? '', /written only by gate-rounds/)
  assert.match(step('Edit', { file_path: `${dir}/grants/card.o_r_7.json` }) ?? '', /written only by gate-rounds/)
  assert.equal(step('Bash', { command: 'mkdir -p /mnt/project-files/gate/o_r_7/r1 && cp /tmp/a.png /mnt/project-files/gate/o_r_7/r1/a.png' }), null)
  assert.match(step('Bash', { command: 'rm /mnt/project-files/gate/o_r_7.json' }) ?? '', /written only by gate-rounds/)
})

// M30: a brief names its Masterplan item, its plan and what counts as accepted; the Planner of a size L task runs on Opus; Reviewer and Researcher serve every kit.
test('team guard (M30): a brief without Item, Plan or Acceptance names each missing line', async () => {
  const { missingLines } = await import('../global/team-guard.mjs')
  const brief = `Role: Programmer · Kit: setup · Size: M${FULL}`
  assert.deepEqual(missingLines(brief), [])
  for (const [line, re] of [['Item:', /\nItem:[^\n]*/], ['Plan:', /\nPlan:[^\n]*/], ['Acceptance:', /\nAcceptance:[^\n]*/]]) {
    assert.ok(missingLines(brief.replace(re, '')).some((m) => m.startsWith(line)), `${line} is required`)
    assert.ok(missingLines(brief.replace(re, `\n${line} <placeholder>`)).some((m) => m.startsWith(line)), `${line} placeholder does not count`)
  }
  assert.ok(missingLines(brief.replace(/\nItem:[^\n]*/, '\nItem: <M<n> or new>')).some((m) => m.startsWith('Item:')), 'Item is M<n> or new')
  assert.deepEqual(missingLines(brief.replace(/\nItem:[^\n]*/, '\nItem: soon')), [], 'plain words are a derived repair, not a gap (#729 a)')
  assert.deepEqual(missingLines(brief.replace(/\nItem:[^\n]*/, '\nItem: new')), [])
})

test('team guard (M30): a Planner runs on Opus 5.6, never on Fable or Sonnet', async () => {
  const { wrongModel } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const id = (tier) => teams.match(new RegExp(`${tier} \\((claude-[\\w.-]+)\\)`, 'i'))[1]
  const brief = (size) => `Role: Planner · Kit: setup · Size: ${size}`
  assert.equal(wrongModel(brief('L'), id('Opus'), teams), null, 'Opus 5.6 is the Planner at L (yskills 2026-12-23)')
  assert.ok(wrongModel(brief('L'), 'fable', teams))
  assert.ok(wrongModel(`${brief('L')}\nModel: fable (a hard plan)`, 'fable', teams), 'a reason does not bring Fable back')
  assert.equal(wrongModel(`${brief('L')}\nModel: fable (yskills named it)`, 'fable', teams), null, 'a model yskills names is used as named')
  assert.ok(wrongModel(brief('L'), id('Sonnet'), teams))
  assert.equal(wrongModel(brief('M'), id('Opus'), teams), null, 'M is Opus too')
  assert.equal(wrongModel(`${brief('M')}\nModel: opus (Fable unavailable)`, id('Opus'), teams), null, 'S5: the way out at M')
  assert.equal(wrongModel(`${brief('L')}\nModel: opus (Fable is out of credits)`, id('Opus'), teams), null, 'the Models line lets Opus take over, said in the brief')
})

// S5 (#546, yskills 2026-11-13, decision 3): a Researcher runs on Opus, a Programmer on Sonnet; Planner and Reviewer on Opus, Fable refused everywhere since 2026-12-27.
test('team guard (S5): the Roster model cells, table-driven', async () => {
  const { wrongModel } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  const brief = (role, size, extra = '') => `Role: ${role} · Kit: setup · Size: ${size}${extra}`
  const rows = [
    ['Planner', 'M', 'opus', '', false], ['Planner', 'M', 'fable', '', true], ['Planner', 'M', 'sonnet', '', true],
    ['Reviewer', 'M', 'opus', '', false], ['Reviewer', 'M', 'fable', '', true], ['Reviewer', 'S', 'sonnet', '', true],
    ['Researcher', 'M', 'sonnet', '', true], ['Researcher', 'M', 'opus', '', false],
    ['Programmer', 'M', 'sonnet', '', true], ['Programmer', 'M', 'sonnet', '\nModel: sonnet (a small mechanical slice)', false], ['Programmer', 'M', 'opus', '', false], ['Programmer', 'L', 'sonnet', '', true], ['Programmer', 'L', 'opus', '', false], ['Programmer', 'S', 'sonnet', '', false], ['Programmer', 'S', 'opus', '', true], ['Programmer', 'S', 'fable', '', true], ['Programmer', 'S', 'fable', '\nModel: fable (a hook change, hard)', true], ['Programmer', 'L', 'fable', '', true], ['Programmer', 'L', 'fable', '\nModel: fable (stuck twice)', true], ['Programmer', 'L', 'fable', '\nModel: fable (xhigh)', true], ['Programmer', 'L', 'fable', '\nModel: fable (effort: xhigh)', true], ['Programmer', 'L', 'fable', '\nModel: fable (at effort xhigh)', true], ['Programmer', 'M', 'sonnet', '\nModel: sonnet (xhigh effort)', true], ['Programmer', 'M', 'sonnet', '\nModel: sonnet (effort medium)', true], ['Programmer', 'M', 'opus', '\nModel: opus (M lead, not hard)', false],
  ]
  for (const [role, size, model, extra, refused] of rows) assert.equal(!!wrongModel(brief(role, size, extra), model, teams), refused, `${role} ${size} on ${model}${extra ? ' with a reason' : ''}`)
})

test('team guard (M30): a Reviewer or Researcher thread starts on every kit, a Programmer still not on video', async () => {
  const { badTeam } = await import('../global/team-guard.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  for (const kit of ['video', 'social', 'setup', 'game']) for (const role of ['Reviewer', 'Researcher']) assert.equal(badTeam(`Role: ${role} · Kit: ${kit} · Size: M`, teams), null, `${role} on ${kit}`)
  assert.ok(badTeam('Role: Programmer · Kit: video · Size: M', teams))
  assert.ok(badTeam('Role: Planner · Kit: social · Size: M', teams))
})

// S9 (#551): 18+ paths never reach GitHub. Three doors: the pre-push hook, push_files / create_or_update_file, the --no-verify deny.
test('neverPush: names a Private18 folder, nacht-*.rpy, kontakt_sex* and a .neverpush prefix, and nothing else', async () => {
  const { neverPush } = await import('../global/rule-guard.mjs')
  assert.deepEqual(neverPush(['src/a.ts', 'game/Private18/x.png', 'game/nacht-02.rpy', 'kontakt_sex_1.png', 'docs/readme.md', 'game/nachtigall.rpy']), ['game/Private18/x.png', 'game/nacht-02.rpy', 'kontakt_sex_1.png'])
  assert.deepEqual(neverPush(['secret/a.png', 'secretary/b.png'], ['secret']), ['secret/a.png'], 'a prefix is a folder, not a string start')
})

test('neverpush CLI: ok only on its exact line, blocks with the path, a rule-guard without the mode does not say ok', () => {
  const script = join(root, 'global/rule-guard.mjs')
  const run = (input) => spawnSync(process.execPath, [script, 'neverpush'], { input, encoding: 'utf8' })
  assert.equal(run('src/a.ts\n').stdout.trim(), 'neverpush: ok')
  const bad = run('src/a.ts\nPrivate18/x.png\n')
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /Private18\/x\.png/)
})

test('pre-push hook: a range whose middle commit adds a Private18 path is blocked and names it, PRE_PR_SKIP does not skip, a neutral range passes', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home, PRE_PR_SKIP: '1' }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    const commit = (file) => { mkdirSync(join(repo, join(file, '..')), { recursive: true }); writeFileSync(join(repo, file), 'x'); g('add', '-A'); g('commit', '-q', '-m', file) }
    commit('a.txt')
    const base = g('rev-parse', 'HEAD').stdout.trim()
    commit('b.txt'); commit('Private18/x.png'); commit('c.txt')
    const head = g('rev-parse', 'HEAD').stdout.trim()
    const hook = join(root, 'global/git-hooks/pre-push')
    const push = (url, lsha, rsha) => spawnSync('sh', [hook, 'origin', url], { cwd: repo, env, input: `refs/heads/main ${lsha} refs/heads/main ${rsha}\n`, encoding: 'utf8' })
    const blocked = push('https://github.com/yverse-studio/x', head, base)
    assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr)
    assert.match(blocked.stdout, /Private18\/x\.png/)
    const mid = g('rev-parse', 'HEAD~2').stdout.trim()
    assert.equal(push('https://github.com/yverse-studio/x', mid, base).status, 0, 'a neutral range passes')
    assert.equal(push('https://example.org/x.git', head, base).status, 0, 'a non-GitHub remote is untouched')
    rmSync(join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    assert.equal(push('https://github.com/other/x', mid, base).status, 1, 'a missing guard copy blocks')
    writeFileSync(join(home, '.claude', 'claude-setup', 'rule-guard.mjs'), '// old, no neverpush mode\n')
    assert.equal(push('https://github.com/other/x', mid, base).status, 1, 'an old copy without the mode blocks')
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('rule guard: push_files and create_or_update_file with a nacht-*.rpy path are blocked, a neutral one is not', () => {
  const script = join(root, 'global/rule-guard.mjs')
  const pre = (tool, tool_input) => spawnSync(process.execPath, [script, 'pre'], { input: JSON.stringify({ tool_name: tool, tool_input, cwd: tmpdir(), session_id: 'np1' }), encoding: 'utf8' }).stderr
  assert.match(pre('mcp__github__push_files', { owner: 'o', repo: 'r', branch: 'b', message: 'm', files: [{ path: 'game/nacht-03.rpy', content: 'x' }] }), /neverPush[\s\S]*nacht-03\.rpy/)
  assert.match(pre('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', branch: 'b', message: 'm', path: 'a/Private18/b.png', content: 'x' }), /neverPush/)
  assert.doesNotMatch(pre('mcp__github__push_files', { owner: 'o', repo: 'r', branch: 'b', message: 'm', files: [{ path: 'src/a.ts', content: 'x' }] }), /neverPush/)
})

test('settings: both files deny --no-verify in any position (-C, -c forms too) and a -c core.hooksPath override', () => {
  for (const f of ['global/settings.json', '.claude/settings.json']) {
    const deny = JSON.parse(readFileSync(join(root, f), 'utf8')).permissions.deny
    assert.ok(deny.includes('Bash(git*push*--no-verify*)'), f)
    assert.ok(deny.includes('Bash(git*-c*core.hooksPath*)'), f)
    // Claude Code reads * as "anything": both forms the coordinator named match.
    const re = (rule) => new RegExp(`^${rule.slice(5, -1).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
    assert.match('git -C ../wt push --no-verify origin main', re('Bash(git*push*--no-verify*)'))
    assert.match('git -c core.hooksPath=/dev/null push origin main', re('Bash(git*-c*core.hooksPath*)'))
  }
})

test('pre-push hook: an umlaut path, a merge commit and an unknown remote sha cannot slip a Private18 path past neverpush', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np2-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np2-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    const put = (file) => { mkdirSync(join(repo, join(file, '..')), { recursive: true }); writeFileSync(join(repo, file), 'x'); g('add', '-A'); g('commit', '-q', '-m', file) }
    g('init', '-q', '-b', 'main'); put('a.txt')
    const base = g('rev-parse', 'HEAD').stdout.trim()
    put('Private18/ä.png')
    const head = g('rev-parse', 'HEAD').stdout.trim()
    const hook = join(root, 'global/git-hooks/pre-push')
    const push = (lsha, rsha) => spawnSync('sh', [hook, 'origin', 'https://github.com/o/x'], { cwd: repo, env, input: `refs/heads/main ${lsha} refs/heads/main ${rsha}\n`, encoding: 'utf8' })
    assert.equal(push(head, base).status, 1, 'an umlaut file name is not quoted past the check')
    g('checkout', '-q', '-b', 'side', base); put('s.txt')
    g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'merge', 'side')
    g('checkout', '-q', '-b', 'x', base); g('merge', '-q', '--no-ff', '-m', 'm2', 'main')
    assert.equal(push(g('rev-parse', 'x').stdout.trim(), base).status, 1, 'a merge commit is walked too')
    assert.equal(push(head, '1234567890123456789012345678901234567890').status, 1, 'an unknown remote sha falls back and still sees the path')
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('pre-push hook: a private second remote, an upper-case host and a root commit cannot hide a Private18 path', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np3-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np3-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'log.showRoot', GIT_CONFIG_VALUE_0: 'false' }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_') && !k.startsWith('GIT_CONFIG_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 'r.png'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'root')
    const head = g('rev-parse', 'HEAD').stdout.trim()
    g('update-ref', 'refs/remotes/nas/main', head) // a private second remote already holds the commit
    const hook = join(root, 'global/git-hooks/pre-push')
    const push = (url, rsha = '0'.repeat(40)) => spawnSync('sh', [hook, 'origin', url], { cwd: repo, env, input: `refs/heads/main ${head} refs/heads/main ${rsha}\n`, encoding: 'utf8' })
    assert.equal(push('https://github.com/o/x').status, 1, 'the nas remote does not hide it, and a root commit is listed even with log.showRoot=false')
    assert.equal(push('https://GitHub.com/o/x').status, 1, 'host case does not matter')
    assert.equal(push('http://local_proxy@127.0.0.1:1234/git/o/x').status, 1, 'a cloud proxy origin counts as GitHub')
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('neverPush: a prefix matches through ./, .. and blanks and without case', async () => {
  const { neverPush } = await import('../global/rule-guard.mjs')
  assert.equal(neverPush(['.//secret/a', 'x/../secret/a', ' secret/a', 'Secret/a', 'secretary/a'], ['secret']).length, 4)
})

test('pre-push hook: a remote repointed at GitHub does not hide its old tracking refs', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np4-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np4-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    g('init', '-q', '-b', 'main'); mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 'x.png'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'x')
    const head = g('rev-parse', 'HEAD').stdout.trim()
    g('update-ref', 'refs/remotes/origin/main', head) // fetched from a private repo, then origin was repointed
    const r = spawnSync('sh', [join(root, 'global/git-hooks/pre-push'), 'origin', 'https://github.com/o/x'], { cwd: repo, env, input: `refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`, encoding: 'utf8' })
    assert.equal(r.status, 1, r.stdout)
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('pre-push hook: a new branch is not blocked for history the destination already holds, only for what it lacks', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np5-home-'))
  const top = mkdtempSync(join(tmpdir(), 'np5-top-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const bare = join(top, 'github.com', 'o', 'x.git') // the destination; its path names github.com
    mkdirSync(bare, { recursive: true })
    const run = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, env, encoding: 'utf8' }) // a global core.hooksPath (the installed setup) must not run on the fixture's own pushes
    run(bare, 'init', '-q', '--bare', '-b', 'main')
    const repo = join(top, 'work'); mkdirSync(repo)
    run(repo, 'init', '-q', '-b', 'main'); mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 'x.png'), 'x'); run(repo, 'add', '-A'); run(repo, 'commit', '-q', '-m', 'old leak')
    run(repo, 'rm', '-q', '-r', 'Private18'); run(repo, 'commit', '-q', '-m', 'removed')
    run(repo, 'push', '-q', bare, 'main') // already on the destination (no hook is installed here)
    run(repo, 'checkout', '-q', '-b', 'feat'); writeFileSync(join(repo, 'a.txt'), 'x'); run(repo, 'add', '-A'); run(repo, 'commit', '-q', '-m', 'neutral')
    const feat = run(repo, 'rev-parse', 'HEAD').stdout.trim()
    const hook = join(root, 'global/git-hooks/pre-push')
    const push = (sha) => spawnSync('sh', [hook, 'origin', bare], { cwd: repo, env, input: `refs/heads/feat ${sha} refs/heads/feat ${'0'.repeat(40)}\n`, encoding: 'utf8' })
    assert.equal(push(feat).status, 0, 'old history the destination already holds does not block a new branch')
    run(repo, 'checkout', '-q', 'feat'); mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 'y.png'), 'x'); run(repo, 'add', '-A'); run(repo, 'commit', '-q', '-m', 'new leak')
    assert.equal(push(run(repo, 'rev-parse', 'HEAD').stdout.trim()).status, 1, 'a new Private18 commit on that branch still blocks')
  } finally { for (const d of [home, top]) rmSync(d, { recursive: true, force: true }) }
})

test('pre-push hook: a tag on a tree (no commit to walk) blocks instead of passing with nothing listed', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np6-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np6-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    g('init', '-q', '-b', 'main'); mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 's.png'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'x')
    const tree = g('rev-parse', 'HEAD^{tree}').stdout.trim()
    const r = spawnSync('sh', [join(root, 'global/git-hooks/pre-push'), 'origin', 'https://github.com/o/x'], { cwd: repo, env, input: `refs/tags/tt ${tree} refs/tags/tt ${'0'.repeat(40)}\n`, encoding: 'utf8' })
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stdout, /does not point at a commit/)
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('pre-push hook: a git replace ref cannot hide a Private18 commit that the push still sends', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np7-home-'))
  const repo = mkdtempSync(join(tmpdir(), 'np7-repo-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const env = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
    const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env, encoding: 'utf8' })
    g('init', '-q', '-b', 'main'); writeFileSync(join(repo, 'a.txt'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'base')
    const base = g('rev-parse', 'HEAD').stdout.trim()
    mkdirSync(join(repo, 'Private18')); writeFileSync(join(repo, 'Private18', 's.png'), 'x'); g('add', '-A'); g('commit', '-q', '-m', 'leak')
    const head = g('rev-parse', 'HEAD').stdout.trim()
    const clean = g('commit-tree', '-p', base, '-m', 'clean', `${base}^{tree}`).stdout.trim()
    g('replace', head, clean) // the log view now shows a clean commit; the push still sends the real objects
    const r = spawnSync('sh', [join(root, 'global/git-hooks/pre-push'), 'origin', 'https://github.com/o/x'], { cwd: repo, env, input: `refs/heads/main ${head} refs/heads/main ${base}\n`, encoding: 'utf8' })
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stdout, /Private18\/s\.png/)
  } finally { for (const d of [home, repo]) rmSync(d, { recursive: true, force: true }) }
})

test('pre-push hook: log.diffMerges, diff.ignoreSubmodules and an insteadOf rewrite cannot hide a Private18 path', () => {
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'np8-home-'))
  const top = mkdtempSync(join(tmpdir(), 'np8-top-'))
  try {
    mkdirSync(join(home, '.claude', 'claude-setup'), { recursive: true })
    cpSync(join(root, 'global/rule-guard.mjs'), join(home, '.claude', 'claude-setup', 'rule-guard.mjs'))
    const base = { ...process.env, CLAUDE_SETUP_HOME: home }
    for (const k of Object.keys(base)) if (k.startsWith('GIT_')) delete base[k]
    const cfg = (pairs) => ({ ...base, GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) })
    const mk = (name) => { const d = join(top, name); mkdirSync(d); return d }
    const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, env: base, encoding: 'utf8' })
    const hook = join(root, 'global/git-hooks/pre-push')
    const run = (cwd, url, input, env) => spawnSync('sh', [hook, 'origin', url], { cwd, env, input, encoding: 'utf8' })
    // 1: a file added inside a merge commit, log.diffMerges=off
    const a = mk('a'); git(a, 'init', '-q', '-b', 'main'); writeFileSync(join(a, 'a.txt'), 'x'); git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'base')
    const b0 = git(a, 'rev-parse', 'HEAD').stdout.trim()
    git(a, 'checkout', '-q', '-b', 'side'); writeFileSync(join(a, 's.txt'), 's'); git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 's')
    git(a, 'checkout', '-q', 'main'); writeFileSync(join(a, 'm.txt'), 'm'); git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'm')
    git(a, 'merge', '-q', '--no-ff', '--no-commit', 'side'); mkdirSync(join(a, 'Private18')); writeFileSync(join(a, 'Private18', 's.png'), 'x'); git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'merge')
    const ah = git(a, 'rev-parse', 'HEAD').stdout.trim()
    assert.equal(run(a, 'https://github.com/o/x', `refs/heads/main ${ah} refs/heads/main ${b0}\n`, cfg([['log.diffMerges', 'off']])).status, 1, 'a merge commit is listed whatever log.diffMerges says')
    // 3: a gitlink at a Private18 path, diff.ignoreSubmodules=all
    const c = mk('c'); git(c, 'init', '-q', '-b', 'main'); writeFileSync(join(c, 'a.txt'), 'x'); git(c, 'add', '-A'); git(c, 'commit', '-q', '-m', 'base')
    const c0 = git(c, 'rev-parse', 'HEAD').stdout.trim()
    git(c, 'update-index', '--add', '--cacheinfo', `160000,${c0},Private18/sub`); git(c, 'commit', '-q', '-m', 'gitlink')
    const ch = git(c, 'rev-parse', 'HEAD').stdout.trim()
    assert.equal(run(c, 'https://github.com/o/x', `refs/heads/main ${ch} refs/heads/main ${c0}\n`, cfg([['diff.ignoreSubmodules', 'all']])).status, 1, 'a gitlink path is listed whatever diff.ignoreSubmodules says')
    // 2: insteadOf sends ls-remote to a private repo that holds the 18+ commit
    const dest = join(top, 'github.com', 'o', 'x.git'); mkdirSync(dest, { recursive: true }); git(dest, 'init', '-q', '--bare', '-b', 'main')
    const d = mk('d'); git(d, 'init', '-q', '-b', 'main'); mkdirSync(join(d, 'Private18')); writeFileSync(join(d, 'Private18', 'x.png'), 'x'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'leak')
    const priv = join(top, 'private.git'); git(top, 'clone', '-q', '--bare', d, priv)
    git(d, 'checkout', '-q', '-b', 'feat'); writeFileSync(join(d, 'n.txt'), 'n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'neutral')
    const dh = git(d, 'rev-parse', 'HEAD').stdout.trim()
    assert.equal(run(d, dest, `refs/heads/feat ${dh} refs/heads/feat ${'0'.repeat(40)}\n`, cfg([[`url.${priv}.insteadOf`, dest]])).status, 1, 'ls-remote against a rewritten URL excludes nothing')
  } finally { for (const x of [home, top]) rmSync(x, { recursive: true, force: true }) }
})

// #591 (yskills, C1 card 2026-11-13): a plan review is one pass/fail list, once; scores and rounds stay for pictures, looks and code.
test('gate.md: plan reviews are pass/fail, once; the score-rule pin in check.mjs is gone', () => {
  const rounds = readFileSync(join(root, '.claude/skills/operator/gate.md'), 'utf8').split(/^## Rounds$/m)[1] ?? ''
  assert.match(rounds, /\*\*Plan reviews are pass\/fail, once\.\*\*[^\n]*second FAIL[^\n]*card/)
  assert.doesNotMatch(readFileSync(join(root, 'scripts/check.mjs'), 'utf8'), /Scored gates \(the score rule\)/)
})

// yskills 2026-12-01 (anime-filter: six threads ran one look; was #576, one reviewer thread up to 3 rounds): one Director thread carries every gate round of an asset, fresh judges are its subagents.
test('gate.md and the Reviewer role: one Director thread per asset carries all rounds', () => {
  const gate = readFileSync(join(root, '.claude/skills/operator/gate.md'), 'utf8')
  assert.match(gate, /One Director thread per asset[\s\S]*every gate round of the asset[\s\S]*no new reviewer thread per round[\s\S]*`Agent` subagents inside it[\s\S]*numbered fixes, each with tile and location/)
  assert.match(readFileSync(join(root, '.claude/skills/operator/roles/reviewer.md'), 'utf8'), /asset's Director \(Opus[^)]*\), carries all gate rounds[^\n]*numbered fixes[^\n]*never a new reviewer thread per round/)
})

// yskills 2026-12-01: reverse-engineering, the lettered gallery and ungated design proposals are standing rules, in the role files, the gate and the rendered brief files.
test('Researcher, Planner, Designer and gate carry the reverse-engineer, copy-and-do-better and gallery rules', async () => {
  const f = (p) => readFileSync(join(root, p), 'utf8')
  assert.match(f('.claude/skills/operator/roles/researcher.md'), /Reverse-engineer first, every project[^\n]*popularity number[^\n]*complain[^\n]*what to copy, what to do better/)
  assert.match(f('.claude/skills/operator/roles/planner.md'), /Copy and do better, every plan[^\n]*`## Copy and do better`[^\n]*popularity number[^\n]*complaint/)
  assert.match(f('.claude/skills/operator/roles/designer.md'), /Gallery first[^\n]*lettered gallery of what already exists[^\n]*popularity number[^\n]*picks the letters[^\n]*no gate round/)
  assert.match(f('.claude/skills/operator/gate.md'), /Design proposals reach yskills first, ungated[^\n]*no gate round, no score and no Director before his pick/)
  const { renderBrief } = await import('../global/card-render.mjs')
  const teams = f('docs/TEAMS.md')
  assert.match(renderBrief('Researcher', teams), /Standing, every project: reverse-engineer/)
  assert.match(renderBrief('Planner', teams), /Copy and do better/)
  assert.match(renderBrief('Designer', teams), /lettered gallery/)
})

// #582 (yskills 2026-11-13): every design-type role starts with references from proven examples, 9 options as one sheet, the owner's pick and all matching skills; the design brief names that step.
test('design-type role files carry the Start step and the design brief names it', () => {
  for (const r of ['designer', 'game-designer', 'content-designer', 'character-td', 'animator']) {
    const t = readFileSync(join(root, `.claude/skills/operator/roles/${r}.md`), 'utf8')
    assert.match(t, /\*\*Start step \(#582\):\*\*[^\n]*proven, working examples[^\n]*9 options[^\n]*one sheet[^\n]*which he likes[^\n]*skills? at start/, `${r}.md`)
  }
  assert.match(readFileSync(join(root, '.claude/skills/operator/briefs.md'), 'utf8'), /design-type item[^\n]*`Start:` line[^\n]*Start step \(#582\)/)
})

// #728 (B1): a playbook too long for the start card arrives as a pointer; the first reply waits for the Read, the start card survives a lost prompt hook and a compaction.
test('rule-guard: a pointer-only playbook is read before the first reply (#728)', () => {
  const id = `pb${process.pid}`, dir = mkdtempSync(join(tmpdir(), 'playbook-')), rolefile = join(tmpdir(), `claude-setup-role-${id}`), tfile = join(dir, 't.jsonl')
  const spawned = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Game Designer · Kit: game · Size: M</wake>' } })
  const readRow = (f) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'rp', name: 'Read', input: { file_path: `/home/user/claude-setup/${f}` } }] } })
  const run = (transcript, text = 'Hi (◕‿◕)') => { writeFileSync(tfile, transcript); return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: tfile, tool_name: 'mcp__hearthbot__post_message', tool_input: { text } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }) }
  try {
    writeFileSync(rolefile, 'Game Designer')
    // #881: the role's skills load from the plugins in a real thread; here they stand as user skills of the test home
    for (const n of ['game-3d', 'game-ux']) { mkdirSync(join(dir, '.claude', 'skills', n), { recursive: true }); writeFileSync(join(dir, '.claude', 'skills', n, 'SKILL.md'), `# ${n}`) }
    assert.ok(statSync(join(root, '.claude/skills/operator/roles/game-designer.md')).size > 9000, 'the case needs a playbook over the card cap')
    const receipt = run(spawned).stderr.match(/TEAMS\.md\): (Thread · .*)/)?.[1] ?? ''
    assert.match(receipt, /^Thread · Game Designer/)
    const unread = run(spawned, `${receipt}\nHi (◕‿◕)`)
    assert.equal(unread.status, 2, 'the right receipt is not enough: the playbook is read first')
    assert.match(unread.stderr, /roles\/game-designer\.md/, 'the refusal names the path')
    const skill = (n) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `s${n}`, name: 'Skill', input: { skill: n } }] } })
    const after = [spawned, readRow('.claude/skills/operator/roles/game-designer.md'), skill('game-3d'), skill('game-ux')].join('\n')
    const done = run(after, `${run(after).stderr.match(/TEAMS\.md\): (Thread · .*)/)?.[1]}\nHi (◕‿◕)`)
    assert.equal(done.status, 0, `after the Read the reply goes out: ${done.stderr}`)
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(rolefile, { force: true }) }
})

test('rule-guard: a start whose prompt hook timed out still gets its role card at the first tool call (#728)', () => {
  const id = `to${process.pid}`, dir = mkdtempSync(join(tmpdir(), 'timeout-')), tfile = join(dir, 't.jsonl')
  try {
    writeFileSync(tfile, JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Planner · Kit: setup · Size: M\nItem: new</wake>' } }))
    const out = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: tfile, tool_name: 'Read', tool_input: { file_path: join(root, 'CLAUDE.md') } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } })
    assert.match(out.stdout, /you are the Planner/, 'no prompt hook ran, the transcript start gives the card')
  } finally { for (const f of ['role', 'start', 'brief']) rmSync(join(tmpdir(), `claude-setup-${f}-${id}`), { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

test('rule-guard: the joined start context of a Planner stays under 10,000 characters (#728)', () => {
  const id = `jc${process.pid}`
  try {
    const out = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: '<wake reason="spawn">Role: Planner · Kit: setup · Size: M\nItem: new</wake>', cwd: root, session_id: id }), encoding: 'utf8' }).stdout
    const context = JSON.parse(out).hookSpecificOutput.additionalContext
    assert.match(context, /you are the Planner/)
    assert.ok(context.length < 10_000, `${context.length} characters`)
  } finally { for (const f of ['role', 'start', 'brief']) rmSync(join(tmpdir(), `claude-setup-${f}-${id}`), { force: true }) }
})

test('team guard: a SessionStart after a compaction prints the stamped role card again (#728)', () => {
  const id = `cp${process.pid}`, rolefile = join(tmpdir(), `claude-setup-role-${id}`)
  const start = (source) => runTeam('start', { cwd: root, session_id: id, source }, { CLAUDE_SETUP_BOOT_FETCH: 'off' }).stdout
  try {
    writeFileSync(rolefile, 'Tester')
    assert.match(JSON.parse(start('compact')).hookSpecificOutput.additionalContext, /you are the Tester[\s\S]*# Tester/, 'the card and the playbook text come back')
    assert.doesNotMatch(start('startup'), /you are the Tester/, 'a plain start has the prompt hook for it')
  } finally { rmSync(rolefile, { force: true }) }
})

test('#755 wiring: the prompt hook prints the full persona once, the short form after it, and a SessionStart after a compaction or a clear brings the full text back', async () => {
  const { persona, personaShort } = await import('../global/rule-guard.mjs')
  const id = `pw${process.pid}`
  const prompt = () => { const out = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'prompt'], { input: JSON.stringify({ prompt: 'wie weit?', cwd: root, session_id: id }), encoding: 'utf8' }).stdout; return JSON.parse(out).hookSpecificOutput.additionalContext.split('\n').find((l) => l.startsWith('Persona:')) }
  const start = (source) => runTeam('start', { cwd: root, session_id: id, source }, { CLAUDE_SETUP_BOOT_FETCH: 'off' })
  try {
    assert.equal(prompt(), persona(root), 'the first prompt of a session: the full text')
    assert.equal(prompt(), personaShort(root), 'the second prompt: the short form')
    start('startup')
    assert.equal(prompt(), personaShort(root), 'a plain start resets nothing')
    start('compact')
    assert.equal(prompt(), persona(root), 'after a compaction: the full text again')
    assert.equal(prompt(), personaShort(root), 'and short after it')
    start('clear')
    assert.equal(prompt(), persona(root), 'after a clear: the full text again')
  } finally { for (const f of ['persona', 'role', 'start', 'brief', 'card', 'model']) rmSync(join(tmpdir(), `claude-setup-${f}-${id}`), { force: true }) }
})

test('rule-guard: a cancelled prompt hook that left its marks still gets the role card once, later in the session (#728)', () => {
  const id = `lc${process.pid}`, dir = mkdtempSync(join(tmpdir(), 'late-card-')), tfile = join(dir, 't.jsonl')
  const marks = ['role', 'start', 'card'].map((f) => join(tmpdir(), `claude-setup-${f}-${id}`))
  const spawn = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Planner · Kit: setup · Size: M\nItem: new</wake>' } })
  const done = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x1', name: 'ToolSearch', input: {} }] } }) + '\n' + JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x1', content: 'ok' }] } })
  const pre = (transcript) => { writeFileSync(tfile, transcript); return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: tfile, tool_name: 'Write', tool_input: { file_path: join(dir, 'a.txt'), content: 'x' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }).stdout }
  try {
    writeFileSync(marks[0], 'Planner'); writeFileSync(marks[1], '') // the hook wrote its stamp and start mark, then was cancelled before it printed
    assert.match(pre(`${spawn}\n${done}`), /you are the Planner/, 'the card comes at the next matching call although work already ran')
    assert.equal(pre(`${spawn}\n${done}`), '', 'and only once')
  } finally { for (const m of marks) rmSync(m, { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

test('rule-guard: the late role card is for the thread, and only a hook row shows it arrived (#728 gate round 1)', () => {
  const id = `g1${process.pid}`, dir = mkdtempSync(join(tmpdir(), 'late-card2-')), tfile = join(dir, 't.jsonl')
  const marks = ['role', 'start', 'card', 'badbrief'].map((f) => join(tmpdir(), `claude-setup-${f}-${id}`))
  const spawn = JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Planner · Kit: setup · Size: M\nItem: new</wake>' } })
  const quoted = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: "rule-guard: you are the ${role.name} of this task" }] } })
  const arrived = JSON.stringify({ type: 'attachment', attachment: { type: 'hook_additional_context', hookEvent: 'UserPromptSubmit', content: 'rule-guard: you are the Planner of this task' } })
  const pre = (transcript, agent_id) => { writeFileSync(tfile, transcript); const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: tfile, agent_id, tool_name: 'Write', tool_input: { file_path: join(dir, 'a.txt'), content: 'x' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_HOME: dir } }); return r.stdout + r.stderr } // the card rides stdout, or stderr when the brief check locked the thread
  try {
    writeFileSync(marks[0], 'Planner')
    assert.equal(pre(`${spawn}\n${quoted}`, 'sub1'), '', 'a subagent call gets no start note')
    assert.equal(existsSync(marks[2]), false, 'and leaves the once-mark')
    assert.match(pre(`${spawn}\n${quoted}`), /you are the Planner/, 'the thread\'s next call gets the card although a Read result quotes the sentence')
    rmSync(marks[2], { force: true }); rmSync(marks[3], { force: true }) // the brief check of that call locked the test's bare brief
    assert.equal(pre(`${spawn}\n${arrived}`), '', 'a hook attachment row with the card means it arrived')
  } finally { for (const m of marks) rmSync(m, { force: true }); rmSync(dir, { recursive: true, force: true }) }
})

// #729 (c): every refusing check of the pre hook has an id and a kind; each refusal writes one log line; a FORM check that refused twice in a session passes the third time (logged `cap`), a SAFETY check never does.
test('rule guard: refusing checks have an id and a kind, log one line per refusal, and a form check passes its third hit', async () => {
  const { GUARD_CHECKS, runChecks, readGuardLog } = await import('../global/rule-guard.mjs')
  assert.deepEqual(GUARD_CHECKS, {
    lock: 'safety', neverpush: 'safety', 'hands-off': 'safety', gate: 'safety', buy: 'safety', layout: 'safety', 'assign-owner': 'safety', commit: 'safety', 'reply-cap': 'safety', reply: 'safety', artifact: 'safety', browser: 'safety', webfetch: 'safety',
    'plan-item-open': 'form', receipt: 'form', 'propose-skills': 'safety', 'opens-window': 'safety', 'archivist-files': 'safety',
    'dupe-check': 'form', pregate: 'safety', 'blender-busy': 'safety', 'blender-runner': 'safety', grill: 'form', 'owner-correction': 'safety',
    'settled-read': 'form', 'find-hang': 'safety', 'guard-mirror': 'safety', 'long-timeout': 'form',
  }, 'the whole table: a flipped kind is a test failure')
  const session = `cap-test-${process.pid}-${Date.now()}`
  const form = [['grill', () => 'add a plan']]
  assert.equal(await runChecks(form, { session }), 'add a plan')
  assert.equal(await runChecks(form, { session }), 'add a plan')
  assert.equal(await runChecks(form, { session }), null, 'the third hit of the same form check passes')
  assert.equal(await runChecks(form, { session: `${session}-other` }), 'add a plan', 'the count is per session')
  const safetyIds = Object.keys(GUARD_CHECKS).filter((id) => GUARD_CHECKS[id] === 'safety')
  for (const id of safetyIds) for (let i = 0; i < 5; i++) assert.equal(await runChecks([[id, () => `refused ${id}`]], { session }), `refused ${id}`, `${id}: safety refusal ${i + 1} is never capped`)
  const log = readGuardLog(session)
  assert.deepEqual(log.filter((l) => l.id === 'grill').map((l) => l.outcome), ['block', 'block', 'cap'])
  for (const id of safetyIds) assert.equal(log.filter((l) => l.id === id && l.outcome === 'block').length, 5, `${id} logged five blocks`)
  assert.ok(log.every((l) => l.id && l.kind && l.outcome && l.at), 'each line has id, kind, outcome and time')
  assert.equal(log.some((l) => GUARD_CHECKS[l.id] === 'safety' && l.outcome === 'cap'), false, 'a safety check is never capped')
  assert.equal(await runChecks([['dupe-check', () => null], ['grill', () => 'second']], { session: `${session}-two` }), 'second', 'a check that passes writes nothing and the chain goes on')
})
test('rule guard: decide has one id per rule, the hook runs every id and the log names it (#878)', async () => {
  const { decideRule, decide, GUARD_CHECKS, DECIDE_IDS, readGuardLog } = await import('../global/rule-guard.mjs')
  const lib = mkdtempSync(join(tmpdir(), 'decide-layout-'))
  try {
    writeFileSync(join(lib, '.layout.json'), JSON.stringify({ why: 'one kind per folder', allow: ['README.md'] }))
    const cases = {
      buy: ['Bash', { command: 'curl https://www.amazon.de/gp/cart/view.html' }],
      layout: ['Write', { file_path: join(lib, 'stray.txt') }],
      'assign-owner': ['Bash', { command: 'gh pr create -t x -r yskills' }],
      commit: ['Bash', { command: 'git commit -m wip' }],
      'reply-cap': ['mcp__hearthbot__post_message', { text: 'x'.repeat(2000) }],
      reply: ['mcp__hearthbot__post_message', { text: 'Gate 4.2/5 (M, round 2): fail, three fixes open.' }],
      artifact: ['Artifact', { type_url: 'u', title: 'x' }],
      browser: ['mcp__Claude_Browser__tabs_context', {}],
      webfetch: ['WebFetch', { url: 'https://x' }, { CLAUDE_CODE_REMOTE: 'true' }],
    }
    assert.deepEqual(Object.keys(cases).sort(), [...DECIDE_IDS].sort(), 'one input per id the hook runs')
    for (const [id, [tool, input, env]] of Object.entries(cases)) {
      assert.equal(decideRule(tool, input, env ?? {})?.[0], id, id)
      assert.equal(GUARD_CHECKS[id], 'safety', `${id} is a safety check`)
    }
    assert.equal(decide('Bash', { command: 'git status' }), null)
    assert.equal(GUARD_CHECKS.decide, undefined, 'the grab-bag id is gone')
    // Live: the hook's main block runs the id and logs it, in the full hook and in the fail-closed safety script.
    for (const mode of ['pre', 'pre-safety']) {
      const session = `decide-${mode}-${process.pid}-${Date.now()}`
      const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command: 'git commit -m wip' }, cwd: tmpdir() }), env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
      assert.equal(r.status, 2, `${mode} refuses a non-conventional commit`)
      assert.deepEqual(readGuardLog(session).map((l) => [l.id, l.outcome]), [['commit', 'block']], `${mode} logs the rule's own id`)
    }
    for (const id of DECIDE_IDS.filter((k) => ['browser', 'webfetch', 'artifact'].includes(k))) {
      const [tool, input, env] = cases[id]
      const session = `decide-${id}-${process.pid}-${Date.now()}`
      const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre-safety'], { input: JSON.stringify({ session_id: session, tool_name: tool, tool_input: input, cwd: tmpdir() }), env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_CODE_REMOTE: env?.CLAUDE_CODE_REMOTE ?? '' }, encoding: 'utf8' })
      assert.equal(r.status, 2, `${id} is refused by the live safety script`)
      assert.equal(readGuardLog(session)[0]?.id, id, `${id} logs under its own id`)
    }
  } finally { rmSync(lib, { recursive: true, force: true }) }
})
test('rule guard: the pre hook logs a refusal with its check id and passes the third identical form refusal (live process)', () => {
  const session = `cap-live-${process.pid}-${Date.now()}`
  const run = () => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command: 'ffmpeg -i a.mp4 b.mp4', timeout: 600000 } }), env: { ...process.env, OS: 'Windows_NT', CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
  assert.equal(run().status, 2)
  assert.equal(run().status, 2)
  assert.equal(run().status, 0, 'third time passes')
})

// #729 (c), gate round 1 fix 4: the project-folder copy of a decision line.
test('card-render logDecision: a real session appends one JSON line per call to guard-log/<date>-<session>.jsonl, a non-UUID session writes nothing', async () => {
  const { logDecision } = await import('../global/card-render.mjs')
  const out = mkdtempSync(join(tmpdir(), 'guard-log-'))
  try {
    const session = '0b1983f6-151b-5d6c-95f2-604da6c6cf48'
    const now = new Date('2026-11-22T16:00:00Z')
    const entry = { at: now.toISOString(), session, id: 'grill', kind: 'form', outcome: 'block' }
    const file = logDecision(entry, out, now)
    assert.equal(file, join(out, 'guard-log', `2026-11-22-${session.replace(/\W/g, '')}.jsonl`))
    logDecision({ ...entry, outcome: 'cap' }, out, now)
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(lines.map((l) => l.outcome), ['block', 'cap'], 'a second call appends a second line')
    assert.equal(logDecision({ ...entry, session: 's1' }, out, now), null)
    assert.equal(logDecision(entry, '', now), null, 'no folder, no line')
    assert.equal(readdirSync(join(out, 'guard-log')).length, 1, 'the non-UUID session wrote nothing')
  } finally { rmSync(out, { recursive: true, force: true }) }
})

// yskills 2026-11-22: `find /` in Git Bash on Windows hung, pinned a core each and grew the kernel Paged Pool past 6 GB. A find with no path or a drive root is refused on Windows.
test('rule guard: on Windows find / and find with no path are refused, find with a project folder passes', async () => {
  const { findHang } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const f = (command, env = W, tool = 'Bash', platform = 'linux') => findHang(tool, { command }, env, platform)
  for (const c of ['find /', 'find / -name x', 'find / -name "*.blend" -type f', 'find /c -name x', 'find /mnt/c/ -name x', 'find C:\\\\ -name x', "find 'C:\\' -name x", 'find C:/ -name x', 'find ~ -name x', 'find $HOME -name x',
    'find', 'find -name x', 'find -type f -name "*.py"', 'find . /  -name x', 'find -L / -name x', 'cd /x && find / -name y | head', 'timeout 60 find / -name x', 'sudo find / -name x', 'bash -c "find / -name x"', 'FOO=1 find / -name x', '/usr/bin/find / -name x', '"C:/Program Files/Git/usr/bin/find.exe" / -name x']) { // path-lint: fixture
    assert.match(f(c) ?? '', /Glob.*Grep|Grep.*Glob/, `refused: ${c}`)
  }
  assert.match(f('find / -name x') ?? '', /Paged Pool/)
  assert.match(f('find') ?? '', /no path/)
  for (const c of ['find ./src -name x', 'find src -name x', 'find /c/Studio/repos/claude-setup -name x', 'find C:/Studio/_claude -maxdepth 2', 'find "$PWD/src" -type f', 'find . -name x', 'find ./a ./b -name x', // path-lint: fixture
    'git commit -m "fix: no find / on Windows"', 'grep -rn "find /" docs', 'echo find /', 'ls /', 'cat > f.sh <<EOF\nfind / -name x\nEOF', 'node scripts/find-owner.mjs /', 'findstr /s x *.txt', 'rg --files /c/Studio']) {
    assert.equal(f(c), null, `allowed: ${c}`)
  }
  assert.equal(f('find / -name x', {}, 'Bash', 'linux'), null, 'cloud (Linux): not a Windows host')
  assert.ok(f('find / -name x', {}, 'Bash', 'win32'), 'the node platform counts')
  assert.ok(f('find / -name x', { STUDIO_ROOT: 'C:/Studio' }), 'STUDIO_ROOT marks the laptop') // path-lint: fixture
  assert.ok(f('find / -name x', { OSTYPE: 'msys' }), 'Git Bash sets OSTYPE')
  assert.equal(f('find / -name x', W, 'Write'), null, 'not a shell tool')
  assert.equal(f('find / -name x', W, 'PowerShell'), null, 'PowerShell find is the Windows string filter')
  assert.equal(f('tasklist | find /i "node"', W, 'PowerShell'), null)
  assert.ok(f('bash -c "find / -name x"', W, 'PowerShell'), 'PowerShell starting Git Bash find is GNU find')
  assert.ok(f('& "C:\\Program Files\\Git\\usr\\bin\\find.exe" / -name x', W, 'PowerShell'), 'Git usr/bin/find.exe is GNU find') // path-lint: fixture
  // gate round 1 (review of #758): the shapes that got past the first version
  for (const c of ['echo "$(find / -name x)"', 'echo `find / -name x`', 'x=$(find / -name x)', 'if true; then find / -name x; fi', 'while true; do find / -name x; done', '! find / -name x', 'cd / && find . -name x', 'cd ~ && find . -name x', "bash -c 'cd / && find . -name x'",
    'find ${HOME}/ -name x', 'find $USERPROFILE -name x', 'find /. -name x', 'find /c/. -name x', 'find \\/ -name x', 'xargs find / -name x', 'sudo -u x find / -name x', 'eval "find / -name x"', 'winpty find /', '2>/dev/null find / -name x',
    'bash -c "bash -c \\"find / -name x\\""', 'find >out.txt', 'find > out.txt -name x']) assert.ok(f(c), `refused: ${c}`)
  // gate round 2: allowed shapes and the small fixes
  for (const c of ["git commit -m 'fix: block `find /` on Windows'", 'git commit -m "$(cat <<\'EOF\'\nfix: guard\n\nThreads ran `find /` in Git Bash.\nEOF\n)"', 'gh pr create --title x --body "$(cat <<\'EOF\'\nBlocks `find /` and `find` with no path.\nEOF\n)"', "cat > notes.md <<'EOF'\nDo not run `find /` here\nEOF", "node scripts/pre-pr.mjs --title 'fix: no `find /` on Windows'", "rg -n '`find /`' docs", "echo 'never $(find / -name x)'",
    'ls | xargs -I{} find {} -name y', 'find . -type f | xargs -I{} find {} -newer x', 'cd / ; cd /c/Studio/repos && find . -name x']) assert.equal(f(c), null, `allowed: ${c}`)
  for (const c of ['env FOO=1 find / -name x', 'env -i A=b find / -name x', 'echo "`find / -name x`"', 'echo "$(find / -name x)"', 'ls | xargs -I{} find / -name y']) assert.ok(f(c), `refused: ${c}`)
  assert.equal(f('C:\\Windows\\System32\\find.exe /i "node" log.txt', W, 'PowerShell'), null, 'the Windows find by path') // path-lint: fixture
  assert.equal(f('tasklist | C:\\Windows\\System32\\find.exe /c "node"', W, 'PowerShell'), null) // path-lint: fixture
  for (const c of ['find --version', 'find --help', 'command -v find', 'git commit -m "docs: find / hangs\n\nmore text"', 'git commit -m "$(cat <<\'EOF\'\nfix: find / on Windows\nEOF\n)"', 'cd src && find . -name x', 'echo $(date)', 'find ./src > out.txt', 'xargs -n1 echo', 'cd /c/Studio/repos && find . -name x']) assert.equal(f(c), null, `allowed: ${c}`)
})
test('rule guard: on Windows a long foreground command needs its own timeout (tool timeout kills the shell, not the child)', async () => {
  const { longNeedsTimeout } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const t = (command, timeout, env = W, tool = 'Bash') => longNeedsTimeout(tool, { command, timeout }, env, 'linux')
  assert.match(t('ffmpeg -i a.mp4 b.mp4', 600000) ?? '', /timeout <seconds>.*laptop-job\.mjs/s)
  assert.match(t('npm ci', 300000, W, 'PowerShell') ?? '', /Wait-Process/)
  for (const c of ['timeout 500 ffmpeg -i a.mp4 b.mp4', 'timeout -k 5 500 ffmpeg x', 'cd x && timeout 90 npm ci', 'timeout -s KILL 30 ffmpeg x', 'timeout -k 5 -s TERM 30 x', 'timeout --signal=KILL 30 x', 'cd /x && export A=1 && timeout 60 ffmpeg x', 'mkdir -p out && timeout 60 npm ci', 'node scripts/laptop-job.mjs --timeout-min 20 -- ffmpeg x']) assert.equal(t(c, 600000), null, c)
  assert.equal(t('Wait-Process -Id 4 -Timeout 300', 600000, W, 'PowerShell'), null, 'PowerShell -Timeout')
  assert.ok(t('Invoke-WebRequest u -TimeoutSec 5; ffmeg x', 600000, W, 'PowerShell'), '-TimeoutSec of another cmdlet is no wrapper')
  assert.match(t('timeout /t 500 && ffmpeg x', 600000) ?? '', /timeout/, 'the cmd.exe sleep is no timeout wrapper')
  for (const c of ['ffmpeg x # timeout 5', 'npm ci; echo "no timeout 5 here"', 'cat docs/laptop-job.mjs.md; ffmpeg x']) assert.ok(t(c, 600000), `refused: ${c}`)
  assert.ok(t('timeout 300 npm ci', 600000, W, 'PowerShell'), 'PowerShell: timeout is the cmd sleep')
  assert.equal(longNeedsTimeout('Bash', { command: 'npm run dev', timeout: 600000, run_in_background: true }, W, 'linux'), null, 'a background start is a service')
  assert.equal(t('ffmpeg x', 120000), null, 'the default 2 min is short')
  assert.equal(t('ffmpeg x', undefined), null, 'no tool timeout given')
  assert.equal(t('ffmpeg x', 600000, {}), null, 'cloud: not a Windows host')
  assert.equal(t('ffmpeg x', 600000, W, 'Write'), null)
})
test('rule guard: the pre hook refuses find / on a Windows host (live process) and lets find ./src pass', () => {
  const session = `find-live-${process.pid}-${Date.now()}`
  const run = (command) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, OS: 'Windows_NT', CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
  const bad = run('find / -name x')
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /Paged Pool/)
  assert.equal(run('find / -name x').status, 2, 'second refusal')
  assert.equal(run('find / -name x').status, 2, 'a safety check is never capped (the third call: a form check would pass here)')
  assert.equal(run('find ./src -name x').status, 0)
})

test('rule guard: the pre hook refuses a long command without its own timeout, and heals on the third identical refusal (live process)', () => {
  const session = `long-live-${process.pid}-${Date.now()}`
  const run = (command, timeout) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command, timeout } }), env: { ...process.env, OS: 'Windows_NT', CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
  assert.equal(run('timeout 600 ffmpeg x', 600000).status, 0)
  assert.equal(run('ffmpeg x', 600000).status, 2)
  assert.match(run('ffmpeg x', 600000).stderr, /timeout <seconds>/)
  assert.equal(run('ffmpeg x', 600000).status, 0, 'a form check passes its third hit')
  assert.equal(run('ffmpeg x', 60000).status, 0)
})

// The find guard reads a command line the way bash does (gate rounds 1 to 3 of #758 and the security pass on its regex version): what bash runs is checked, what bash treats as text is not.
test('rule guard: shellWords gives the commands bash would run, with quotes, heredocs and substitutions read as bash reads them', async () => {
  const { shellWords } = await import('../global/rule-guard.mjs')
  const cmds = (t, ps) => shellWords(t, ps).filter((w) => !/^[()]$/.test(w[0])).map((w) => w.join(' '))
  assert.deepEqual(cmds('cd "/c/My Dir" && find . -name \'*.py\' | head -3; echo done'), ['cd /c/My Dir', 'find . -name *.py', 'head -3', 'echo done'])
  assert.deepEqual(cmds('echo "a $(find / -name x) b"'), ['find / -name x', 'echo a SUBST b'], 'a substitution in double quotes runs')
  assert.deepEqual(cmds("echo 'a $(find / -name x) `find /`'"), ['echo a $(find / -name x) `find /`'], 'single quotes are text')
  assert.deepEqual(cmds('echo "it\'s `find /` now"'), ['find /', "echo it's SUBST now"], 'an apostrophe inside double quotes opens nothing')
  assert.deepEqual(cmds('echo "\\$(find /) and \\`find /\\`"'), ['echo $(find /) and `find /`'], 'escaped substitutions are text')
  assert.deepEqual(cmds("cat > f.md <<'EOF'\nrun `find /` and $(find /)\nEOF\nls"), ['cat > f.md', 'ls'], 'a quoted heredoc is text')
  assert.deepEqual(cmds('cat > f.md <<EOF\nrun $(find / -name x) here\nEOF\nls'), ['cat > f.md', 'find / -name x', 'ls'], 'a bare heredoc runs its substitutions')
  assert.deepEqual(cmds('cat <<-"END" | wc\n\t`find /`\n\tEND\necho ok'), ['cat', 'wc', 'echo ok'], 'tab-stripped heredoc, quoted')
  assert.deepEqual(cmds('x=$(find / -name "$(basename a)")'), ['basename a', 'find / -name SUBST', 'x=SUBST'], 'nested substitution')
  assert.deepEqual(cmds('ls 2>&1 | xargs -I{} find {} -name y # find /'), ['ls 2>&1', 'xargs -I{} find {} -name y'], 'redirect, placeholder, comment')
  assert.deepEqual(cmds('{ find / ; } ; diff <(find /c) x'), ['find /', 'find /c', 'diff SUBST x'], 'brace group, process substitution')
  assert.deepEqual(cmds('find C:\\\\ -name x; find ${HOME}/a'), ['find C:\\ -name x', 'find ${HOME}/a'])
  assert.deepEqual(cmds('& "C:\\Program Files\\Git\\usr\\bin\\find.exe" / -name `"x`"', true), ['C:\\Program Files\\Git\\usr\\bin\\find.exe / -name "x"'], 'PowerShell: a backslash is a path character, the backtick escapes') // path-lint: fixture
  assert.deepEqual(shellWords('(cd / && ls); pwd'), [['('], ['cd', '/'], ['ls'], [')'], ['pwd']], 'a subshell is marked')
  assert.deepEqual(cmds('echo "unterminated $(find /'), ['find /', 'echo unterminated SUBST'], 'a broken line still ends')
})
test('rule guard: the find guard follows bash, not the text (heredoc bodies, quotes inside quotes, cd in a subshell)', async () => {
  const { findHang } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const f = (command, tool = 'Bash') => findHang(tool, { command }, W, 'linux')
  for (const c of ['cat > f.md <<EOF\nlist: $(find / -name x)\nEOF', 'cat <<EOF\n`find /`\nEOF', 'echo "it\'s `find / -name x` now"', 'echo "a \'b\' $(find / -name x)"', 'git commit -m "docs: `find /` hangs"', 'x="$(cd / && find . -name y)"',
    'diff <(find / -name a) b', '{ find / -name x; }', 'cd / && cd . && find . -name y', 'cd /c && cd .. && find . -name y', 'cd /; (cd src; ls); find . -name y', 'find /cygdrive/c -name x', 'time find / -name x', 'find "/" -name x', "find '/c/' -name x",
    'find / -name x 2>/dev/null | head', 'nice -n 5 find / -name x', 'timeout -s KILL 60s find / -name x', 'ionice -c 3 find / -name x', '\\find / -name x', 'FIND / -name x', 'bash -lc "find / -name x"', 'sh -c \'find\'', 'cd && find . -name y', 'pushd / && find . -name y']) assert.ok(f(c), `refused: ${c}`)
  for (const c of ["cat > f.md <<'EOF'\nlist: $(find / -name x)\nEOF", 'cat > f.md <<"EOF"\n`find /`\nEOF\nfind ./src -name x', 'echo "\\$(find / -name x)"', "git commit -m 'docs: `find /` hangs'", 'git commit -m "it\'s find / that hangs; never run find"', 'cd ~ && cd proj && find . -name y', 'cd ~; cd Studio/repos/claude-setup; find . -name y',
    'cd / && ls; cd - && find . -name y', '(cd / && ls); find . -name y', 'x=$(cd / && ls); find . -name y', 'find . -path "*/node_modules" -prune -o -name x -print', 'find ./a -newer / -name x', 'find src \\( -name a -o -name b \\)', 'find "$(git rev-parse --show-toplevel)" -name x', 'find ./src -name x 2>/dev/null > out.txt',
    'echo "find /" >> notes.md', 'sed -n "/find \\//p" f.txt', 'node -e "console.log(`find /`.length)"'.replace(/`/g, "'"), 'cat docs/find.md', 'which find', 'type find', 'man find', 'findstr /s x *.txt', './find-big.sh /', 'npm run find -- /']) assert.equal(f(c), null, `allowed: ${c}`)
  assert.equal(f('find /i "node" log.txt', 'PowerShell'), null)
  assert.equal(f('Get-ChildItem | find /c /v ""', 'PowerShell'), null)
  assert.ok(f('bash -c "cd / && find . -name x"', 'PowerShell'))
  const big = `git commit -m "${'find / and `x` $(y) << '.repeat(4000)}"`
  const t0 = performance.now()
  f(big)
  assert.ok(performance.now() - t0 < 500, 'a 100 KB message is scanned in well under the hook budget')
})
test('rule guard: the timeout wrapper is read as a command, not as text', async () => {
  const { longNeedsTimeout } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const t = (command, tool = 'Bash') => longNeedsTimeout(tool, { command, timeout: 600000 }, W, 'linux')
  for (const c of ['/usr/bin/timeout 300 npm test', 'time timeout 300 npm test', 'if true; then timeout 60 npm ci; fi', 'A=1 timeout 60 npm ci', 'timeout 1.5h npm ci', 'node "C:/Studio/repos/claude-setup/scripts/laptop-job.mjs" --timeout-min 20 -- ffmpeg x', '(timeout 60 npm ci)']) assert.equal(t(c), null, c) // path-lint: fixture
  for (const c of ['npm ci', 'npm ci && echo "timeout 60 npm ci"', 'npm ci # timeout 60', 'node scripts/other.mjs laptop-job.mjs.bak', 'timeout /t 60', 'timeout -s 60 npm ci', "echo 'x' && npm ci"]) assert.ok(t(c), `refused: ${c}`)
})

// Final gate round 1 of #758: a substitution inside double quotes is parsed to its real end, so the quotes and heredocs inside it belong to it.
test('rule guard: quotes and heredocs inside a substitution do not end the outer string', async () => {
  const { findHang, shellWords, longNeedsTimeout } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const f = (command) => findHang('Bash', { command }, W, 'linux')
  const cmds = (t) => shellWords(t).filter((w) => !/^[()]$/.test(w[0])).map((w) => w.join(' '))
  assert.deepEqual(cmds('files="$(find "$dir" -name \'*.md\')"; echo ok'), ['find $dir -name *.md', 'files=SUBST', 'echo ok'])
  assert.deepEqual(cmds('git commit -m "$(cat <<\'EOF\'\nfix: the "x" case; 1) mention `find /` once\nEOF\n)" && git push'), ['cat', 'git commit -m SUBST', 'git push'])
  for (const c of ['files="$(find "$dir" -name \'*.md\')"', 'echo "$(find "$PWD/src" -type f | wc -l) files"', 'n="$(find "./src" -name x | wc -l)"', 'echo "count: $(find "/c/Studio/repos/claude-setup/docs" -name \'*.md\' | wc -l)"', 'for f in "$(find "$ROOT" -name x)"; do echo "$f"; done',
    'git commit -m "$(cat <<\'EOF\'\nfix: the "x" case; mention `find` once\nEOF\n)"', 'git commit -m "$(cat <<\'EOF\'\n1) blocks `find /`\nEOF\n)"', 'gh pr create --title x --body "$(cat <<\'EOF\'\nHe said "stop" and `find / -name x` hung.\nEOF\n)"', "x=$(cat <<'EOF'\na ) `find`\nEOF\n)",
    'echo "$(echo "$(find "./a" -name x)")"', 'echo "a `find "./src" -name x` b"']) assert.equal(f(c), null, `allowed: ${c}`)
  for (const c of ['echo "$(ls "x"; find / -name y)"', 'out="$(cd "/" && find . -name y)"', 'n="$(test -d "$d" && find / -name x | wc -l)"', 'echo "$(printf "%s" a; find /c -name x)"', 'echo "$(echo "$(find "/" -name x)")"', 'x="$(cat <<EOF\n$(find / -name x)\nEOF\n)"',
    'time -p find / -name x', 'setsid find / -name x', 'find /./ -name x', 'find /c/./ -name x']) assert.ok(f(c), `refused: ${c}`)
  const t = (command) => longNeedsTimeout('Bash', { command, timeout: 600000 }, W, 'linux')
  for (const c of ['git status && timeout 300 npm test', 'env A=1 timeout 60 x', 'nice timeout 60 x', 'nice -n 5 timeout 60 x', 'for i in 1 2; do timeout 60 x; done', 'cd x', 'echo hi', '']) assert.equal(t(c), null, `passes: ${c}`)
  for (const c of ['git status && npm test', 'env A=1 npm ci', 'for i in 1 2; do npm ci; done']) assert.ok(t(c), `refused: ${c}`)
})

// Counted gate round 2 of #758: here-strings, case patterns, [[ ]], arrays, function names, extglob and ${...} are read as bash reads them.
test('rule guard: a here-string is no heredoc, and the word find as a pattern, array value or function name is no command', async () => {
  const { findHang, shellWords, longNeedsTimeout } = await import('../global/rule-guard.mjs')
  const W = { OS: 'Windows_NT' }
  const f = (command) => findHang('Bash', { command }, W, 'linux')
  const cmds = (t) => shellWords(t).filter((w) => !/^[()]$/.test(w[0])).map((w) => w.join(' '))
  assert.deepEqual(cmds('read a <<< "$x"\nfind / -name x'), ['read a <<< $x', 'find / -name x'], 'the line after a here-string is still a command')
  assert.deepEqual(cmds('wc -l <<< "$(find / -name x)"'), ['find / -name x', 'wc -l <<< SUBST'])
  assert.deepEqual(cmds('case "$c" in\n  find) echo f ;;\n  a|find) ls ;;\n  *) find / ;;\nesac\necho end'), ['case $c in', 'echo f', 'ls', 'find /', 'esac', 'echo end'])
  assert.deepEqual(cmds('case $x in find) echo a;; grep|find) echo b;; esac; pwd'), ['echo a', 'echo b', 'esac', 'pwd'])
  assert.deepEqual(cmds('[[ $c =~ ^(find|grep)$ && -n "$(ls)" ]] && echo y'), ['ls', '[[ $c =~ ^(find|grep)$ && -n SUBST ]]', 'echo y'])
  assert.deepEqual(cmds('arr=(find "a b" $(ls)); find() { echo no; }; echo ${x:-$(pwd)} ${HOME}/a'), ['ls', 'arr=()', 'echo no', 'pwd', 'echo SUBST ${HOME}/a'])
  for (const c of ['wc -l <<< "$(find / -name x)"', 'while read f; do echo $f; done <<< "$(find / -name x)"', 'read a <<< "$x"\nfind / -name x', 'grep foo <<< "$v"\nfind / -name x', 'echo ${x:-$(find / -name y)}', 'echo "${x:-`find /`}"',
    'case $x in\n a) find / -name y ;;\nesac', 'case $x in a) find / ;; esac', '[[ -n "$(find / -name x)" ]] && echo y', '[[ -d x ]] && find / -name y', 'arr=($(find / -name x))', 'f() { find / -name x; }; f', 'x=$(case a in a) find / ;; esac)']) assert.ok(f(c), `refused: ${c}`)
  for (const c of ['grep foo <<< "$(find ./src -name x)"', 'read a b <<< "$line"; find ./src -name x', "grep -c x <<< $out\necho 'never $(find / -name x)'", 'case "$cmd" in\n  find) echo f ;;\n  *) echo o ;;\nesac', 'case $x in find|grep) echo y ;; esac', 'case $x in\n  find | grep) echo y ;;\nesac',
    '[[ $cmd =~ ^(find|grep)$ ]] && echo y', '[[ $cmd == find ]] && echo y', 'arr=(find)', 'tools=(find grep sed); echo ${tools[0]}', 'shopt -s extglob; ls !(find|x)', 'find() { echo no; }', 'function find() { echo no; }', 'echo ${x:-find} ${#arr[@]}', 'echo $((1<<2)) $(( (a+b) * 2 ))',
    'for ((i=0;i<3;i++)); do echo $i; done', 'if [[ -f a ]]; then find ./src -name x; fi']) assert.equal(f(c), null, `allowed: ${c}`)
  assert.deepEqual(cmds("echo $'it\\'s' && find / -name x"), ["echo it\\'s", 'find / -name x'], "$'...' ends at its own quote")
  assert.deepEqual(cmds('if [[ $c =~ ^(find|grep)$ ]]; then ls; fi'), ['if [[ $c =~ ^(find|grep)$ ]]', 'then ls', 'fi'])
  assert.ok(f("echo $'it\\'s' && find / -name x"))
  assert.equal(f("git commit -m $'it\\'s find / again'"), null)
  assert.equal(f('while [[ $x =~ ^(find)$ ]]; do x=1; done'), null)
  const t = (command, tool = 'Bash') => longNeedsTimeout(tool, { command, timeout: 600000 }, W, 'linux')
  assert.equal(t('bash -c "timeout 60 npm ci"'), null, 'a timeout inside bash -c counts')
  assert.equal(t('bash -c "timeout 300 npm ci"', 'PowerShell'), null, 'also from the PowerShell tool')
  assert.ok(t('bash -c "npm ci"'))
  assert.ok(t('timeout 300 npm ci', 'PowerShell'), 'PowerShell\'s own timeout is the cmd sleep')
})

// #810 (gate of PR 808, point 2). Measured 2026-11-29 with `claude -p` (CLI 2.1.332), skillOverrides { ponytail: "off" }: a bare
// Skill("ponytail") comes back as a tool_result with is_error: true and content
// "<tool_use_error>Skill ponytail is disabled for model invocation in skillOverrides settings</tool_use_error>".
test('rule-guard: a Skill call whose result is an error does not count as loaded, and the refusal names the listed name (#810)', async () => {
  const { skillsUnloaded, threadReceipt, toolCalls, skillStatus } = await import('../global/rule-guard.mjs')
  const post = 'mcp__hearthbot__post_message'
  const use = (id, skill) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } })
  const res = (id, content, isError) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } })
  const failed = [use('s1', 'ponytail'), res('s1', '<tool_use_error>Skill ponytail is disabled for model invocation in skillOverrides settings</tool_use_error>', true)].join('\n')
  assert.equal(toolCalls(failed)[0].error, true)
  const msg = skillsUnloaded(post, { text: 'hi' }, ['ponytail'], failed, { ponytail: 'setup-skills:ponytail' })
  assert.match(msg ?? '', /ponytail/, 'a failed call does not satisfy the guard')
  assert.match(msg ?? '', /setup-skills:ponytail/, 'the refusal names the listed name')
  // the same error text without the flag (an older transcript shape) is still an error
  assert.ok(skillsUnloaded(post, { text: 'hi' }, ['ponytail'], [use('s1', 'ponytail'), res('s1', '<tool_use_error>Skill ponytail is disabled</tool_use_error>')].join('\n')))
  // is_error alone marks a failure, whatever the text (gate round 1, F2)
  assert.ok(skillsUnloaded(post, { text: 'hi' }, ['ponytail'], [use('s1', 'ponytail'), res('s1', 'Unknown skill: ponytail', true)].join('\n')))
  const ok = [failed, use('s2', 'setup-skills:ponytail'), res('s2', 'Launching skill: setup-skills:ponytail')].join('\n')
  assert.equal(skillsUnloaded(post, { text: 'hi' }, ['ponytail'], ok), null, 'the listed name that launched counts')
  const rules = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
  assert.match(threadReceipt('Programmer', 'Role: Programmer · Kit: setup · Size: S', failed, rules), / skills: none · /, 'the receipt does not print a skill that failed')
  assert.match(threadReceipt('Programmer', 'Role: Programmer · Kit: setup · Size: S', ok, rules), / skills: setup-skills:ponytail · /)
  // skillStatus names the plugin copy of a skill a plugin ships
  const home = mkdtempSync(join(tmpdir(), 'skst-'))
  const p = join(home, 'cache', 'setup-skills', 'x')
  mkdirSync(join(p, 'skills', 'ponytail'), { recursive: true }); writeFileSync(join(p, 'skills', 'ponytail', 'SKILL.md'), '#')
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true })
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'setup-skills@claude-setup-mods': [{ installPath: p }] } }))
  assert.deepEqual(skillStatus(['ponytail', 'toolbox'], { root, home, cwd: home }).listed, { ponytail: 'setup-skills:ponytail' })
  rmSync(home, { recursive: true })
})

// #885: a guard that crashes or times out must not let the call through (hooks docs: a failed or timed-out PreToolUse hook does not block unless `onFailure: "block"`).
test('fail closed: a crashing pre guard blocks, a crashing form check passes, a crashing safety check blocks', async () => {
  const { runChecks } = await import('../global/rule-guard.mjs')
  for (const f of ['global/rule-guard.mjs', 'global/team-guard.mjs']) {
    const r = spawnSync(process.execPath, [join(root, f), 'pre'], { input: 'not json {', encoding: 'utf8', timeout: 5000 })
    assert.equal(r.status, 2, `${f} pre: a crash (unreadable input) must block`)
    assert.match(r.stderr, /crash|failed/i, `${f}: the refusal says why`)
  }
  const boom = () => { throw new Error('boom') }
  assert.match(await runChecks([['neverpush', boom]]) ?? '', /neverpush.*(crash|failed)/i, 'a safety check that throws blocks')
  assert.match(await runChecks([['gate', async () => { throw new Error('boom') }]]) ?? '', /gate.*(crash|failed)/i, 'also when async')
  assert.equal(await runChecks([['grill', boom], ['long-timeout', () => null]]), null, 'a form check that throws is skipped')
  assert.match(await runChecks([['grill', boom], ['gate', () => 'gate says no']]) ?? '', /gate says no/, 'the chain goes on after a form crash')
})

test('fail closed: installed PreToolUse guards carry onFailure block, no other guard entry does', () => {
  const { home, settings } = installedHooks()
  try {
    const entries = Object.entries(settings.hooks ?? {}).flatMap(([event, list]) => list.flatMap((h) => h.hooks.map((x) => ({ event, ...x }))))
    const pre = entries.filter((e) => e.event === 'PreToolUse' && /(rule-guard\.mjs" pre-safety|team-guard\.mjs" pre)$/.test(e.command))
    assert.equal(pre.length, 2, 'rule-guard pre-safety and team-guard pre are installed (the rule form entry is soft, #876)')
    for (const e of pre) assert.equal(e.onFailure, 'block', `${e.command}: a failed or timed-out PreToolUse guard must block`)
    for (const e of entries.filter((x) => !pre.includes(x))) assert.equal(e.onFailure, undefined, `${e.event} ${e.command}: only the two safety guards fail closed (a prompt hook that blocks on failure would stop every prompt)`)
  } finally { rmSync(home, { recursive: true, force: true }) }
  // the setup-guards plugin (global/hooks/hooks.json) registers the same entries with the same field
  const all = pluginEntries()
  const cpre = all.filter((e) => e.event === 'PreToolUse' && /(rule-guard\.mjs" pre-safety|team-guard\.mjs" pre)$/.test(e.command))
  assert.equal(cpre.length, 2, 'hooks.json: rule-guard pre-safety and team-guard pre')
  for (const e of cpre) assert.equal(e.onFailure, 'block', `hooks.json ${e.command}: a failed or timed-out PreToolUse guard must block`)
  for (const e of all.filter((x) => !cpre.includes(x))) assert.equal(e.onFailure, undefined, `hooks.json ${e.event} ${e.command}: only the two safety guards fail closed`)
})

// #876: the rule guard's PreToolUse hook is two entries. `pre-safety` fails closed (onFailure block); `pre-form` has no onFailure, so a form fault or a slow form check never stops a call.
test('split guard (#876): pre-safety crash blocks and refuses a safety call, pre-form crash and a safety call pass, a form refusal comes only from pre-form', () => {
  const run = (mode, input, env = {}) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', ...env } })
  assert.equal(run('pre-safety', 'not json {').status, 2, 'a crash in the safety script blocks')
  assert.equal(run('pre-form', 'not json {').status, 0, 'a crash in the form script lets the call through')
  const push = { tool_name: 'mcp__github__push_files', tool_input: { owner: 'o', repo: 'r', branch: 'b', message: 'm', files: [{ path: 'game/nacht-03.rpy', content: 'x' }] }, cwd: tmpdir(), session_id: 'split1' }
  assert.equal(run('pre-safety', push).status, 2, 'neverpush is a safety check')
  assert.equal(run('pre-form', push).status, 0, 'the form script does not run safety checks')
  const post = { tool_name: 'Bash', tool_input: { command: 'ffmpeg -i a.mp4 b.mp4', timeout: 600000 }, cwd: tmpdir(), session_id: `split2-${process.pid}` }
  rmSync(join(tmpdir(), `claude-setup-guardlog-split2-${process.pid}.jsonl`), { force: true })
  assert.equal(run('pre-safety', post, { OS: 'Windows_NT' }).status, 0, 'long-timeout is a form check: the safety script lets it pass')
  assert.equal(run('pre-form', post, { OS: 'Windows_NT' }).status, 2, 'the form script refuses it')
})

test('split guard (#876): a Done post that names Gate with an open plan item: pre-safety writes no once-mark, pre-form refuses and marks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'split-plan-'))
  const id = `splitplan${process.pid}`
  const once = join(tmpdir(), `claude-setup-plan-${id}`), log = join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`)
  try {
    mkdirSync(join(dir, 'claude-setup'), { recursive: true })
    writeFileSync(join(dir, 'PLAN.json'), JSON.stringify({ items: [{ id: 'M7', status: 'open' }] }))
    const t = join(dir, 't.jsonl')
    writeFileSync(t, JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Programmer · Kit: setup · Size: S\nItem: M7</wake>' } }))
    const run = (mode) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: dir, session_id: id, agent_id: 'a1', transcript_path: t, tool_name: 'mcp__hearthbot__post_message', tool_input: { text: 'Done: Gate PASS https://github.com/o/r/pull/1 (◕‿◕)' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_HOME: dir, PLAN_FILE: join(dir, 'PLAN.json') } })
    run('pre-safety')
    assert.equal(existsSync(once), false, 'pre-safety never spends a form check\'s once-mark')
    assert.equal(run('pre-form').status, 2, 'pre-form still refuses the open plan item'); assert.equal(existsSync(once), true)
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(once, { force: true }); rmSync(log, { force: true }) }
})

test('split guard (#876): a rejected brief naming a real role gets no role stamp from either half, in either order, and the lock is set', () => {
  for (const order of [['pre-form', 'pre-safety'], ['pre-safety', 'pre-form']]) {
    const dir = mkdtempSync(join(tmpdir(), 'split-stamp-'))
    const id = `splitstamp${process.pid}${order[0]}`.replace(/\W/g, '')
    const files = ['role', 'badbrief', 'start', 'startpending', 'card'].map((k) => join(tmpdir(), `claude-setup-${k}-${id}`))
    try {
      for (const f of files) rmSync(f, { force: true })
      const t = join(dir, 't.jsonl')
      writeFileSync(t, JSON.stringify({ type: 'user', message: { content: '<wake reason="spawn">Role: Reviewer</wake>' } })) // a role and nothing else: the brief check rejects it
      for (const mode of order) spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: root, session_id: id, transcript_path: t, tool_name: 'Write', tool_input: { file_path: join(dir, 'a.txt'), content: 'x' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_HOME: dir } })
      assert.equal(existsSync(files[1]), true, `${order}: the brief lock is set`)
      assert.equal(existsSync(files[0]) ? readFileSync(files[0], 'utf8').trim() : '', '', `${order}: a rejected brief gets no role stamp`)
    } finally { rmSync(dir, { recursive: true, force: true }); for (const f of files) rmSync(f, { force: true }) }
  }
})

test('split guard (#876): the gate probe: a raised timeout on a gate post is refused by pre-form and pre-safety issues no grant; without it the grant is issued', () => {
  const dir = mkdtempSync(join(tmpdir(), 'split-probe-'))
  const id = `splitprobe${process.pid}`
  const rolefile = join(tmpdir(), `claude-setup-role-${id}`)
  try {
    writeFileSync(rolefile, 'Reviewer')
    const t = join(dir, 't.jsonl')
    writeFileSync(t, JSON.stringify({ type: 'assistant', message: { model: 'sonnet-test', content: [] } }))
    const body = join(dir, 'body.md'); writeFileSync(body, 'Gate 4/5 (S, round 1)\n1 CI pass\n')
    const cmd = `node ~/.claude/claude-setup/gate-rounds.mjs record split_probe_asset --body-file ${body}`
    const run = (mode, tool_input) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: dir, session_id: id, transcript_path: t, tool_name: 'Bash', tool_input }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), OS: 'Windows_NT' } })
    const grants = () => (existsSync(join(dir, 'gate', 'grants')) ? readdirSync(join(dir, 'gate', 'grants')) : [])
    assert.equal(run('pre-form', { command: cmd, timeout: 300000 }).status, 2, 'long-timeout refuses in pre-form')
    assert.equal(run('pre-safety', { command: cmd, timeout: 300000 }).status, 0, 'pre-safety passes the call')
    assert.deepEqual(grants(), [], 'pre-safety asked the form checks (probe) and issued no grant for a call pre-form refuses')
    assert.equal(run('pre-safety', { command: cmd }).status, 0)
    assert.equal(grants().length, 1, 'the same call without the raised timeout issues the grant')
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(rolefile, { force: true }) }
})

test('split guard (#876): both modes are installed with the right onFailure', () => {
  const { home, settings } = installedHooks()
  try {
    const entries = (settings.hooks.PreToolUse ?? []).flatMap((h) => h.hooks.map((x) => ({ matcher: h.matcher, ...x })))
    const safety = entries.filter((e) => /rule-guard\.mjs" pre-safety$/.test(e.command)), form = entries.filter((e) => /rule-guard\.mjs" pre-form$/.test(e.command))
    assert.equal(safety.length, 1); assert.equal(form.length, 1)
    assert.equal(safety[0].onFailure, 'block'); assert.equal(form[0].onFailure, undefined, 'a form entry that times out must not block')
    assert.equal(safety[0].matcher, form[0].matcher, 'same tools')
    assert.equal(entries.filter((e) => /rule-guard\.mjs" pre$/.test(e.command)).length, 0, 'no single all-in-one entry any more')
  } finally { rmSync(home, { recursive: true, force: true }) }
  // the setup-guards plugin registers both modes too, only the safety one failing closed, on the same tools
  const cl = pluginEntries().filter((e) => e.event === 'PreToolUse')
  const csafety = cl.filter((e) => /rule-guard\.mjs" pre-safety$/.test(e.command)), cform = cl.filter((e) => /rule-guard\.mjs" pre-form$/.test(e.command))
  assert.equal(csafety.length, 1); assert.equal(cform.length, 1)
  assert.equal(csafety[0].onFailure, 'block'); assert.equal(cform[0].onFailure, undefined)
  assert.equal(csafety[0].matcher, cform[0].matcher, 'hooks.json: same tools')
  assert.equal(cl.filter((e) => /rule-guard\.mjs" pre$/.test(e.command)).length, 0, 'hooks.json: no all-in-one entry')
})

// #885, gate round 1: bookkeeping after the checks (the Artifact ledger write) is not a check; its failure must not block the call.
test('fail closed: an unwritable Artifact ledger does not block the call', () => {
  const session = `ledger-${process.pid}-${Date.now()}`
  const ledger = join(tmpdir(), `claude-setup-artifacts-${session.replace(/\W/g, '')}`)
  mkdirSync(ledger) // a directory where the ledger file should be: writeFileSync throws EISDIR
  try {
    const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], {
      input: JSON.stringify({ session_id: session, cwd: root, tool_name: 'Artifact', tool_input: { url: 'https://claude.ai/artifact/x', file_path: '/tmp/x.html' } }), encoding: 'utf8', timeout: 5000,
    })
    assert.equal(r.status, 0, `the ledger write failed and blocked the call: ${r.stderr}`)
  } finally { rmSync(ledger, { recursive: true, force: true }) }
})

// #885, gate round 1: the note-only steps of the pre hook (here the role stamp) are not checks; a crash in one must not block the call.
test('fail closed: a crashing note step (role stamp) does not block the call', () => {
  const session = `stamp-${process.pid}-${Date.now()}`
  const stamp = join(tmpdir(), `claude-setup-role-${session.replace(/\W/g, '')}`)
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'))
  const transcript = join(dir, 't.jsonl')
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: '<wake reason="spawn">\nRole: Programmer · Kit: setup · Size: S\n</wake>' } })}\n`)
  mkdirSync(stamp) // a directory where the stamp file belongs: writeFileSync throws EISDIR
  try {
    const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], {
      input: JSON.stringify({ session_id: session, cwd: root, transcript_path: transcript, tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8', timeout: 5000,
    })
    assert.equal(r.status, 0, `a note step crashed and blocked the call: ${r.stderr}`)
    assert.ok(!/crashed/.test(r.stderr), r.stderr)
  } finally { const id = session.replace(/\W/g, ''); for (const f of ['role', 'card', 'start']) rmSync(join(tmpdir(), `claude-setup-${f}-${id}`), { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }) }
})

test('fail closed: the off switch still works on unreadable input, and an unregistered check id fails closed', async () => {
  const { runChecks } = await import('../global/rule-guard.mjs')
  for (const f of ['global/rule-guard.mjs', 'global/team-guard.mjs']) {
    const env = { ...process.env, CLAUDE_SETUP_RULE_GUARD: 'off', CLAUDE_SETUP_TEAM_GUARD: 'off' }
    assert.equal(spawnSync(process.execPath, [join(root, f), 'pre'], { input: 'x{', encoding: 'utf8', timeout: 5000, env }).status, 0, `${f}: off switch`)
  }
  assert.match(await runChecks([['not-registered', () => { throw new Error('boom') }]]) ?? '', /crashed/)
})

// #885, gate round 1: the brief lock is set by the start step, a safety check: a crash there blocks the call, on every retry, and never spends the once-marks.
test('fail closed: the brief lock is set on every retry, whatever the transcript shows (crash, blocked rows, a read, a killed hook); a healthy brief is not locked', () => {
  const row = (type, content) => `${JSON.stringify({ type, message: { role: type, content } })}\n`
  const spawn = (role) => row('user', `<wake reason="spawn"><relay>\nRole: ${role} · Kit: setup · Size: S${role === 'Programmer' ? FULL : ''}</relay></wake>`)
  // what Claude Code appends: a call this hook blocked (call, then its error result), and a call that worked (a Read and its result)
  const blocked = (n) => row('assistant', [{ type: 'tool_use', id: `b${n}`, name: 'Bash', input: { command: 'ls' } }]) + row('user', [{ type: 'tool_result', tool_use_id: `b${n}`, is_error: true, content: 'PreToolUse hook error: rule-guard: the pre guard crashed' }])
  const read = (n) => row('assistant', [{ type: 'tool_use', id: `r${n}`, name: 'Read', input: { file_path: '/x' } }]) + row('user', [{ type: 'tool_result', tool_use_id: `r${n}`, content: 'file text' }])
  const setup = (name, brief, { dangling = false, pending = false, rows = '' } = {}) => {
    const session = `lock-${name}-${process.pid}-${Date.now()}`, id = session.replace(/\W/g, '')
    const dir = mkdtempSync(join(tmpdir(), 'lock-')), transcript = join(dir, 't.jsonl')
    const f = (kind) => join(tmpdir(), `claude-setup-${kind}-${id}`)
    writeFileSync(transcript, brief + rows)
    if (dangling) symlinkSync(join(dir, 'missing', 'lock'), f('badbrief')) // the lock file cannot be written, existsSync still says it is not there
    if (pending) writeFileSync(f('startpending'), '')
    const call = () => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], {
      input: JSON.stringify({ session_id: session, cwd: root, transcript_path: transcript, tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8', timeout: 5000,
    })
    const append = (text) => writeFileSync(transcript, readFileSync(transcript, 'utf8') + text)
    const clean = () => { for (const k of ['badbrief', 'card', 'start', 'role', 'startpending']) rmSync(f(k), { recursive: true, force: true }); rmSync(join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`), { force: true }); rmSync(dir, { recursive: true, force: true }) }
    return { f, call, append, clean }
  }
  for (const dangling of [true, false]) {
    const t = setup(dangling ? 'unwritable' : 'writable', spawn('Nonsense'), { dangling })
    try {
      for (const n of [1, 2, 3]) {
        const r = t.call()
        assert.equal(r.status, 2, `dangling=${dangling}, call ${n} must be blocked, got ${r.status}: ${r.stderr}`)
        if (dangling) { assert.match(r.stderr, /crashed/); assert.ok(!existsSync(t.f('start')), 'the once-marks wait until the lock is set') } else assert.ok(existsSync(t.f('badbrief')), 'the lock is set')
        t.append(blocked(n) + read(n)) // the retry sees the blocked call and then a call that worked
      }
    } finally { t.clean() }
  }
  { // the hook was killed after the pending mark: no lock yet, a read already worked; the retry must still set the lock
    const t = setup('killed', spawn('Nonsense'), { pending: true, rows: read(9) })
    try {
      const r = t.call()
      assert.equal(r.status, 2, r.stderr)
      assert.ok(existsSync(t.f('badbrief')), 'the lock is set')
      assert.ok(!existsSync(t.f('startpending')), 'the pending mark is gone')
    } finally { t.clean() }
  }
  { // a healthy brief: no lock, no pending mark left
    const t = setup('healthy', spawn('Programmer'))
    try {
      const r = t.call()
      assert.equal(r.status, 0, r.stderr)
      assert.ok(!existsSync(t.f('badbrief')) && !existsSync(t.f('startpending')), 'no lock, no pending mark')
    } finally { t.clean() }
  }
})

// #891 (O1): a cancelled prompt hook and a first call the pre hook does not match (Read, Glob, Grep): the brief check still runs at the first matched call.
// A thread with a successful matched call (it already worked, say in a new container) keeps going.
test('#891: a first successful Read after a cancelled prompt hook does not skip the brief check; an earlier matched call does', () => {
  const row = (type, content) => `${JSON.stringify({ type, message: { role: type, content } })}\n`
  const call = (n, name, input) => row('assistant', [{ type: 'tool_use', id: `c${n}`, name, input }]) + row('user', [{ type: 'tool_result', tool_use_id: `c${n}`, content: 'ok' }])
  const brief = row('user', '<wake reason="spawn"><relay>\nRole: Nonsense · Kit: setup · Size: S</relay></wake>')
  for (const [name, rows, locked] of [['read', call(1, 'Read', { file_path: '/x' }) + call(2, 'Glob', { pattern: '*' }) + call(3, 'Grep', { pattern: 'x' }), true], ['worked', call(1, 'Bash', { command: 'ls' }), false]]) {
    const session = `o1-${name}-${process.pid}-${Date.now()}`, id = session.replace(/\W/g, '')
    const dir = mkdtempSync(join(tmpdir(), 'o1-')), transcript = join(dir, 't.jsonl')
    const f = (kind) => join(tmpdir(), `claude-setup-${kind}-${id}`)
    writeFileSync(transcript, brief + rows)
    try {
      const r = spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre-safety'], {
        input: JSON.stringify({ session_id: session, cwd: root, transcript_path: transcript, tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8', timeout: 5000,
      })
      assert.equal(existsSync(f('badbrief')), locked, `${name}: lock ${locked ? 'set' : 'not set'} (status ${r.status}: ${r.stderr})`)
      assert.equal(r.status, locked ? 2 : 0, `${name}: ${r.stderr}`)
    } finally { for (const k of ['badbrief', 'card', 'start', 'role', 'startpending']) rmSync(f(k), { recursive: true, force: true }); rmSync(join(tmpdir(), `claude-setup-guardlog-${id}.jsonl`), { force: true }); rmSync(dir, { recursive: true, force: true }) }
  }
})

test('#891: the tools startFromTranscript counts as work are the ones the pre hook matches (install.mjs, hooks.json)', async () => {
  const { PRE_MATCHER } = await import('../global/rule-guard.mjs')
  assert.equal(readFileSync(join(root, 'install.mjs'), 'utf8').match(/RULE_PRE = '([^']*)'/)?.[1], PRE_MATCHER)
  const hooks = JSON.parse(readFileSync(join(root, 'global/hooks/hooks.json'), 'utf8')).hooks.PreToolUse.filter((h) => h.hooks.some((x) => /rule-guard\.mjs" pre-safety$/.test(x.command)))
  assert.deepEqual(hooks.map((h) => h.matcher), [PRE_MATCHER])
})

// #891 (O2): a team-guard that cannot be imported is no pass: briefCheck throws, so the safety half blocks the call.
test('#891: a broken team-guard makes the brief check throw instead of passing the brief', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'o2-'))
  try {
    cpSync(join(root, 'global/rule-guard.mjs'), join(dir, 'rule-guard.mjs'))
    writeFileSync(join(dir, 'team-guard.mjs'), "throw new Error('broken team-guard')\n")
    const { briefCheck } = await import(pathToFileURL(join(dir, 'rule-guard.mjs')).href)
    await assert.rejects(briefCheck('<wake reason="spawn">Role: Nonsense · Kit: setup · Size: S</wake>', root), /team-guard\.mjs could not be loaded/)
    assert.equal(await briefCheck('a plain prompt, no spawn', root), '', 'a prompt that is no spawn never needs team-guard')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// #911 (plan #905, slice 6): every Roster role has a row in the Decides table of docs/TEAMS.md (Who checks): what it decides alone and what it never does.
test('#911: every Roster role has a Decides row; roleOf keeps it in its own field and leaves row as the Roster says', async () => {
  const { rosterNames } = await import('../global/team-guard.mjs')
  const { roleOf, roleCard } = await import('../global/rule-guard.mjs')
  const { renderRoster } = await import('../global/card-render.mjs')
  const teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
  for (const role of rosterNames(teams)) {
    const r = roleOf(`Role: ${role} · Kit: setup · Size: S`, teams)
    assert.match(r.decides, /^ Decides alone: .+\. Never: .+\.$/, `${role} has no Decides row in docs/TEAMS.md, Who checks`)
    assert.doesNotMatch(r.row, /Decides alone/, `${role}: row is read to its end by modelCell and wrongModel, nothing is appended to it`)
  }
  assert.equal(roleOf('Role: Programmer · Kit: setup · Size: S', teams).decides.match(/reversible.*Never: re-plans/s)?.length, 1, 'a builder decides reversible details and never re-plans')
  assert.match(roleCard(roleOf('Role: Programmer · Kit: setup · Size: S', teams), ''), /Decides alone: .*reversible/, 'the role card carries the row')
  assert.doesNotMatch(renderRoster({ teams, hash: 'x', date: 'd' }), /Decides alone/, 'ROSTER.md model fields stay clean')
})

test('#909 G4.3: the daily reader posts one chat line per wait of ISSUES.md ## Waits older than 24 h, with owner, age and fallback, without the tick', () => {
  const t = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), '.claude/skills/operator/templates/loop/routine.md'), 'utf8')
  const step = t.split('\n').find((l) => /## Waits/.test(l) && /24 h/.test(l)) ?? ''
  assert.ok(step, 'a step names ## Waits and 24 h')
  for (const w of ['ISSUES.md', 'owner', 'age', 'fallback', 'ONE chat line']) assert.ok(step.includes(w), w)
  assert.doesNotMatch(step, /tick/)
})

test('#908 G3.2: templates/loop/tick.md holds the hourly tick: five steps, the exempt waits, restart from the handoff, two counts', () => {
  const loop = join(fileURLToPath(new URL('..', import.meta.url)), '.claude/skills/operator/templates/loop')
  const t = existsSync(join(loop, 'tick.md')) ? readFileSync(join(loop, 'tick.md'), 'utf8').replace(/\s+/g, ' ').toLowerCase() : ''
  assert.ok(t, 'templates/loop/tick.md exists')
  for (const s of ['(a)', '(b)', '(c)', '(d)', '(e)', 'ISSUES.md', 'list_threads', 'fewer than three', '`working` is never touched', 'a gate verdict', 'an owner card', 'a running laptop job', 'a named item', 'no handoff file: the item\'s brief plus branch and PR', 'a second stall starts nothing', 'after a `Done:` the mark ends', 'ready since', 'over two hours', 'question to the coordinator', 'over 60 minutes', 'nothing to do: no post', 'is not resumed', 'either brief gets `restart of:', 'the old one is resolved', 'an item already waiting so is skipped', 'a `done:` line, a question to the coordinator', 'message_coordinator', 'create_trigger', 'fetch -q origin main', 'show origin/main:', '`goal: no open milestone`', 'enabled: false', 'set_thread_resolved', 'view stale since', 'read_thread', 'only while the header is 2 to 3 h old', 'go to end', '`list_triggers` for the id', 'each counts once', '2 to 3 h old', '60 to 120 minutes', 'another open thread of that role is only resolved', '`/handoff/` path is no stall', 'task stays on', 'create_new_session_on_fire: true', '0 * * * *', 'notifications: {}']) assert.ok(t.includes(s.toLowerCase()), s)
  assert.doesNotMatch(t, /git -c \S+ pull/, 'a session branch has no upstream: fetch origin main, never a bare pull')
  const r = readFileSync(join(loop, 'routine.md'), 'utf8').split('\n').find((l) => l.startsWith('11. ')) ?? ''
  assert.match(r, /tick\.md/, 'routine step 11 points dead threads to the tick')
  assert.match(readFileSync(join(loop, '../../../../../docs/LOOP.md'), 'utf8'), /tick\.md.*per tick.*coordinator wake/, 'LOOP.md Limits names the measured cost, both parts')
  assert.match(readFileSync(join(loop, '../../roles/project-manager.md'), 'utf8'), /tick\.md/, 'the coordinator playbook sends a milestone to the tick')
})

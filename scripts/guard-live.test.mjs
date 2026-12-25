// #1034 (S4a): every check of the pre hook answers a live call. A check is a row of GUARD_CHECKS (kind, file, tools). For each tool of each row this file sends
// one sample call through the real hook process and asks three things: does hooks.json hand that tool to rule-guard.mjs at all, does the check answer, and does it
// answer under its own id. A check that is written, tested as a function and never called in a session (settled-read, 2026-12-06 to 2026-12-25) is red here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { GUARD_CHECKS } from '../global/rule-guard.mjs'
import { GUARD_FILES } from '../global/team-guard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const hooks = JSON.parse(readFileSync(join(root, 'global/hooks/hooks.json'), 'utf8')).hooks.PreToolUse
const POST = 'mcp__hearthbot__post_message', THREAD = 'mcp__hearthbot__message_thread', COORDINATOR = 'mcp__hearthbot__message_coordinator'
const same = (tools, input) => Object.fromEntries(tools.map((t) => [t, input]))
const SHELLS = ['Bash', 'PowerShell'], FILES = ['Write', 'Edit'], POSTS = [POST, THREAD, COORDINATOR]
const spawned = (brief) => JSON.stringify({ type: 'user', message: { content: `<wake reason="spawn"><note>${brief}</note></wake>` } })
const HOME_GUARDS = '/home/u/.claude/claude-setup'

// One row per check: `calls` holds a sample input per tool; `set` prepares the call's own folder `w` (tmp = the temp folder, files = the project files) and
// returns what the call needs beside its input: env, the session's role, the transcript. `gone` names guard files this install lacks.
const CASES = {
  lock: { calls: { Bash: { command: 'ls' } }, set: (w) => { writeFileSync(join(w.tmp, `claude-setup-badbrief-${w.session}`), 'Brief check: (1) no Role line. Do no work') } },
  neverpush: { calls: {
    mcp__github__push_files: { files: [{ path: 'Private18/a.md', content: 'x' }] },
    ...same(['mcp__github__create_or_update_file', 'mcp__github__delete_file'], { path: 'Private18/a.md' }),
  } },
  'hands-off': { calls: same(FILES, { file_path: '/x/script.md' }), set: () => ({ role: 'Social Lead', cwd: root }) },
  gate: { calls: {
    ...same(SHELLS, { command: 'gh pr merge 7' }), ...same(FILES, { file_path: `${HOME_GUARDS}/rule-guard.mjs` }),
    mcp__github__merge_pull_request: { pullNumber: 7 }, mcp__github__add_issue_comment: { issue_number: 7, body: 'Gate 4/5 (S, round 1)' },
  } },
  buy: { calls: { ...same(SHELLS, { command: 'curl https://www.amazon.de/gp/cart/view.html' }), 'mcp__claude-in-chrome__navigate': { url: 'https://shop.example/checkout' } } },
  layout: { calls: same(FILES, (w) => ({ file_path: join(w.dir, 'lib', 'stray.txt') })), set: (w) => { mkdirSync(join(w.dir, 'lib')); writeFileSync(join(w.dir, 'lib', '.layout.json'), '{"allow":["README.md"]}') } },
  'assign-owner': { calls: { Bash: { command: 'gh pr create -t x -r yskills' }, mcp__github__update_pull_request: { pullNumber: 7, reviewers: ['yskills'] } } },
  commit: { calls: { Bash: { command: 'git commit -m wip' } } },
  'reply-cap': { calls: { [POST]: { text: 'x'.repeat(2000) } } },
  reply: { calls: { [POST]: { text: 'Gate 4.2/5 (M, round 2): fail, three fixes open.' } } },
  artifact: { calls: {
    Artifact: { file_path: '/x/page.html', title: 'x' }, 'mcp__remote-devices__create_artifact': { title: 'x' },
    'mcp__claude-artifacts__publish_version': { title: 'x', content: '<!DOCTYPE html>' },
    'mcp__claude-artifacts__publish_files': { title: 'x', files: [{ as: 'index.html', path: '/x/index.html' }] },
    'mcp__claude-artifacts__create_from_type': { slug: '0a1b2c3d-0000-4000-8000-000000000000', title: 'x' },
  } },
  browser: { calls: { mcp__Claude_Browser__navigate: { url: 'https://example.com' } } },
  webfetch: { calls: { WebFetch: { url: 'https://example.com' } }, set: () => ({ env: { CLAUDE_CODE_REMOTE: 'true' } }) },
  'plan-item-open': { calls: { [POST]: { text: 'Done: https://github.com/o/r/pull/1' } }, set: (w) => {
    writeFileSync(join(w.dir, 'PLAN.json'), '{"items":[{"id":"M3","status":"doing"}]}')
    return { env: { PLAN_FILE: join(w.dir, 'PLAN.json') }, transcript: spawned('Role: Programmer · Kit: setup · Size: S\nItem: M3') }
  } },
  receipt: { calls: { [POST]: { text: 'Bin dran' } }, set: () => ({ cwd: root, transcript: spawned('Role: Game Designer · Kit: game · Size: S') }) },
  'propose-skills': { calls: { propose_skills: { proposals: [] } } },
  'opens-window': { calls: { Bash: { command: 'explorer .' } } },
  'archivist-files': { calls: { Bash: { command: 'rm approval/a.png' }, PowerShell: { command: 'Remove-Item approval\\a.png' }, ...same(FILES, (w) => ({ file_path: join(w.dir, 'approval', 'a.png') })) }, set: (w) => { // in a thread without a role stamp
    mkdirSync(join(w.dir, 'approval'))
    for (const f of ['INDEX.md', 'a.png']) writeFileSync(join(w.dir, 'approval', f), 'x')
    return {}
  } },
  'dupe-check': { calls: same(SHELLS, { command: 'curl -O https://sketchfab.com/3d-models/coat-0123456789abcdef' }) },
  pregate: { calls: same(POSTS, { text: 'Done: https://github.com/o/r/pull/1' }), set: () => ({ role: 'Character TD' }) },
  'build-check': { calls: same(POSTS, { text: 'Done: https://github.com/o/r/pull/1\nBuild: builds/game.zip' }), set: () => ({ role: 'Programmer' }) },
  'owner-correction': { calls: { [POST]: { text: 'Done: https://github.com/o/r/pull/1' } }, set: () => ({ transcript: spawned('Role: Programmer · Kit: setup · Size: S\nOwner correction: https://claude.ai/code/x#cmsg_01ABC') }) },
  'blender-busy': { calls: same(SHELLS, { command: 'blender -b f.blend' }), set: () => ({ env: { CLAUDE_SETUP_PROCS: 'blender -b --python bl_server.py' } }) },
  'blender-runner': { calls: same(SHELLS, { command: 'blender -b f.blend' }), set: () => ({ env: { STUDIO_ROOT: '/studio' } }) },
  'find-hang': { calls: { Bash: { command: 'find / -name x' }, PowerShell: { command: 'bash -c "find / -name x"' } }, set: () => ({ env: { OS: 'Windows_NT' } }) },
  'guard-mirror': { gone: ['gate-rounds.mjs'], calls: same(FILES, { file_path: '/home/u/.claude/plugins/installed_plugins.json' }) }, // with the counter there, `gate` refuses this write first
  'long-timeout': { calls: same(SHELLS, { command: 'ffmpeg -i a.mp4 b.mp4', timeout: 600000 }), set: () => ({ env: { OS: 'Windows_NT' } }) },
  grill: { calls: { Write: { file_path: '/x/PLAN.md' }, mcp__github__create_pull_request: { title: 'docs: plan' } }, set: () => ({ transcript: spawned('Role: Planner · Kit: app · Size: L') }) },
  'settled-read': { calls: { mcp__hearthbot__request_decision: { question: 'Hair copper or black?', options: [{ label: 'Copper' }, { label: 'Black' }] } }, set: (w) => {
    mkdirSync(join(w.files, 'claude-setup'))
    writeFileSync(join(w.files, 'claude-setup', 'SETTLED.md'), '# Settled, 2026-12-06 22:00 UTC · settled 1 · rows 0123abcd; data\n\n- 2026-12-01 hair stays copper, no bangs · source: CH_Luna/DECISIONS.md\n')
  } },
}

const halfOf = (kind) => (kind === 'safety' ? 'pre-safety' : 'pre-form')
const matcherOf = (half) => hooks.find((h) => h.hooks.some((x) => x.command.endsWith(`rule-guard.mjs" ${half}`))).matcher
let n = 0
// An install that lacks the files of `gone` (or holds them cut short: `broken`): a copy of the guard files beside a curl that downloads nothing, or that delivers this checkout's copy.
function install(dir, gone, { delivers, broken }) {
  const guards = join(dir, 'guards'), bin = join(dir, 'bin')
  for (const d of [guards, bin]) mkdirSync(d)
  for (const f of GUARD_FILES.filter((g) => !gone.includes(g))) copyFileSync(join(root, 'global', f), join(guards, f))
  if (broken) for (const f of gone) writeFileSync(join(guards, f), '#!/usr/bin/env node\nexport const x = {\n')
  const copy = `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then cp "${join(root, 'global')}/\${3##*/}" "$2"; shift 3; else shift; fi\ndone\n`
  writeFileSync(join(bin, 'curl'), delivers ? copy : '#!/bin/sh\nexit 22\n', { mode: 0o755 })
  return { guards, env: { PATH: `${bin}:${process.env.PATH}` } }
}
// Sends one sample call through one half of the hook, as its own process in its own temp and project folder.
async function call({ calls, set, gone: lacks = [] }, tool, half, { gone = lacks, ...how } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-live-'))
  const w = { dir, tmp: join(dir, 'tmp'), files: join(dir, 'files'), session: `live${process.pid}x${++n}` }
  try {
    for (const d of [w.tmp, w.files, join(dir, 'home')]) mkdirSync(d)
    const { guards, env: extra } = gone.length ? install(dir, gone, how) :{ guards: join(root, 'global') }
    const { env = {}, role, transcript = '', cwd = dir } = set?.(w) ?? {}
    writeFileSync(join(dir, 't.jsonl'), transcript)
    writeFileSync(join(w.tmp, `claude-setup-card-${w.session}`), '') // the start work (brief check, role card) is not what this file asks about
    if (role) writeFileSync(join(w.tmp, `claude-setup-role-${w.session}`), role)
    const input = typeof calls[tool] === 'function' ? calls[tool](w) : calls[tool]
    const child = spawn(process.execPath, [join(guards, 'rule-guard.mjs'), half], { stdio: 'pipe', env: {
      ...process.env, NODE_TEST_CONTEXT: '', OS: '', OSTYPE: '', STUDIO_ROOT: '', CLAUDE_CODE_REMOTE: '', CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_SETUP_PROCS: '', CLAUDE_SETUP_NEW_ARTIFACT: '', CLAUDE_SETUP_BROWSER: '',
      TMPDIR: w.tmp, TEMP: w.tmp, TMP: w.tmp, CLAUDE_SETUP_TMP: w.tmp, CLAUDE_SETUP_PROJECT_FILES: w.files, CLAUDE_SETUP_HOME: join(dir, 'home'), ...env, ...extra,
    } })
    let out = '', err = ''
    child.stdout.on('data', (c) => { out += c })
    child.stderr.on('data', (c) => { err += c })
    child.stdin.end(JSON.stringify({ session_id: w.session, transcript_path: join(dir, 't.jsonl'), cwd, tool_name: tool, tool_input: input }))
    const status = await new Promise((done, fail) => { child.on('close', done); child.on('error', fail) })
    let log = []
    try { log = readFileSync(join(w.tmp, `claude-setup-guardlog-${w.session}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) } catch { /* no line, no answer */ }
    return { status, out, err, log }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
// All calls, eight processes at a time.
async function all(jobs, fn) {
  const out = []
  let next = 0
  await Promise.all(Array.from({ length: 8 }, async () => { while (next < jobs.length) { const i = next++; out[i] = await fn(...jobs[i]) } }))
  return out
}
// What is wrong with the answer, or null. A note answers with a text and lets the call go on; every other kind refuses it.
function fault(id, r) {
  const { kind } = GUARD_CHECKS[id], first = r.log[0]
  if (kind === 'note') return r.status === 0 && first?.id === id && first.outcome === 'note' && /additionalContext/.test(r.out) ? null : `no note (exit ${r.status}, log ${JSON.stringify(first ?? null)})`
  return r.status === 2 && first?.id === id && first.kind === kind && first.outcome === 'block' ? null : `no refusal under its own id (exit ${r.status}, log ${JSON.stringify(first ?? null)}, ${r.err.slice(0, 160)})`
}
const ask = (id, tool, how) => call(CASES[id], tool, halfOf(GUARD_CHECKS[id].kind), how)
const live = Object.entries(GUARD_CHECKS).flatMap(([id, c]) => c.tools.map((tool) => [id, tool]))

test('GUARD_CHECKS lists every check the hook runs, and each has one sample call per tool here', () => {
  const src = readFileSync(join(root, 'global/rule-guard.mjs'), 'utf8')
  const block = src.split('const allSteps = [')[1].split('\n        ]')[0]
  const decide = [...src.match(/export const DECIDE_IDS = \[([^\]]*)\]/)[1].matchAll(/'([\w-]+)'/g)].map((m) => m[1])
  const run = [...[...block.matchAll(/^ {10}(?:\[|held\()'([\w-]+)'/gm)].map((m) => m[1]), ...decide]
  assert.deepEqual(Object.keys(GUARD_CHECKS).sort(), run.sort(), 'the hook and the table name the same checks')
  assert.deepEqual(Object.keys(CASES).sort(), Object.keys(GUARD_CHECKS).sort(), 'a check without a sample call')
  for (const [id, c] of Object.entries(GUARD_CHECKS)) assert.deepEqual(Object.keys(CASES[id].calls).sort(), [...c.tools].sort(), `${id}: one sample call per tool`)
})
test('hooks.json hands every tool of every check to the half that runs it', () => {
  const missed = live.filter(([id, tool]) => !new RegExp(`^(?:${matcherOf(halfOf(GUARD_CHECKS[id].kind))})$`).test(tool))
  assert.deepEqual(missed.map((m) => m.join(': ')), [], 'the hook is never called for these')
})
test('every check answers a live call of each of its tools under its own id', async () => {
  const results = await all(live, async (id, tool) => { const why = fault(id, await ask(id, tool)); return why && `${id}, ${tool}: ${why}` })
  assert.deepEqual(results.filter(Boolean), [], 'these checks do not answer')
})

// A file the hook loads for some checks only. Without it, or with it cut short, a safety check refuses the calls it would have looked at, a form check or a note lets them go, and
// every other check and every plain call goes on as before.
const LOADED = [...new Set(Object.values(GUARD_CHECKS).map((c) => c.file))].filter((f) => f !== 'rule-guard.mjs')
const PLAIN = { calls: {
  Bash: { command: 'git status', timeout: 600000 }, PowerShell: { command: 'Get-ChildItem' }, Write: { file_path: '/x/notes.md' }, Edit: { file_path: '/x/src/app.vue' },
  [POST]: { text: 'Bin dran, die Tests laufen.' }, [THREAD]: { text: 'The branch has a new head.' }, [COORDINATOR]: { text: 'asset-guard.mjs is missing here.' }, mcp__github__create_pull_request: { title: 'fix: x' },
} }
function without(id, gone, r) {
  const { file, kind } = GUARD_CHECKS[id], first = r.log[0]
  if (file !== gone) return fault(id, r)
  if (kind !== 'safety') return r.status === 0 && first?.id === id && first.outcome === 'crash-pass' ? null : `not let go (exit ${r.status}, log ${JSON.stringify(first ?? null)})`
  return r.status === 2 && GUARD_CHECKS[first?.id]?.file === gone && r.err.includes(gone) ? null : // the first of the file's checks that looks at the call refuses it
    `not refused with the file named (exit ${r.status}, log ${JSON.stringify(first ?? null)}, ${r.err.slice(0, 200)})`
}
for (const gone of LOADED) {
  const lacks = (id) => [...new Set([gone, ...(CASES[id].gone ?? [])])]
  test(`without ${gone} its safety checks refuse their own calls, and no other call changes`, async () => {
    const results = await all(live, async (id, tool) => { const why = without(id, gone, await ask(id, tool, { gone: lacks(id) })); return why && `${id}, ${tool}: ${why}` })
    assert.deepEqual(results.filter(Boolean), [])
    const plain = await all(Object.keys(PLAIN.calls).flatMap((tool) => ['pre-safety', 'pre-form'].flatMap((half) => ['Programmer', 'Animator', 'Archivist'].map((role) => [tool, half, role]))), async (tool, half, role) => {
      const r = await call({ ...PLAIN, set: () => ({ role }) }, tool, half, { gone: [gone] })
      return r.status !== 0 && `${role}, ${tool}, ${half}: ${r.err.slice(0, 200)}`
    })
    assert.deepEqual(plain.filter(Boolean), [], 'a plain call is refused')
    const done = await call({ calls: { [POST]: { text: 'Done: https://github.com/o/r/pull/1' } }, set: () => ({ role: 'Programmer', transcript: spawned('Role: Programmer') }) }, POST, 'pre-safety', { gone: [gone] })
    assert.equal(done.status, 0, `a Done: that names no build and answers no correction: ${done.err}`)
  })
  const own = live.filter(([id]) => GUARD_CHECKS[id].file === gone)
  test(`${gone}: a copy that does not parse counts as missing, and a missing one is fetched by the first call that needs it`, async () => {
    const broken = await all(own, async (id, tool) => { const why = without(id, gone, await ask(id, tool, { gone: lacks(id), broken: true })); return why && `${id}, ${tool}: ${why}` })
    assert.deepEqual(broken.filter(Boolean), [])
    const fetched = await all(own, async (id, tool) => { const why = fault(id, await ask(id, tool, { gone: lacks(id), delivers: true })); return why && `${id}, ${tool}: ${why}` })
    assert.deepEqual(fetched.filter(Boolean), [], 'the check does not answer after the download')
  })
}

// #869 slice 4 of the owner-regressions plan (#865): the played build beside the approved references, old files refused.
// Gate goals G4.1 to G4.6; each was red on main (no scripts/build-check.mjs, no buildHandInMissing).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { manifest, check, stamp } from './build-check.mjs'
import { buildHandInMissing as handInOf, ownerRows } from '../global/asset-guard.mjs'
import { seen } from './guard-seen.mjs'

const buildHandInMissing = seen('build-check', handInOf, (role, env) => ({ role, env }))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const ORH = '| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |\n|---|---|---|---|---|---|---|---|---|'
const OLD = 'old A-pose bytes'
const listText = (o = {}) => ['## Rows', ORH,
  `| OR-01 | 2026-12-01 | "characters stand in A-pose, they look floating" | https://claude.ai/x#cmsg_01A | all | eye: feet on the ground, arms down | npc/approval/idle.png | ${o.old ?? sha(OLD)} | ${o.status ?? 'active'} |`,
  '| OR-02 | 2026-12-02 | "the menu must open with Escape, not with M" | https://claude.ai/x#cmsg_01B | build | cmd: node -e "process.exit(0)" | none, a key check | none, no file replaced | active |',
  '', '## Build scenes', '| Scene | Ref |', '|---|---|', '| market | market/approval/market.png |', '| beach | none, no approved picture yet |', ''].join('\n')

// A project-files root with the list, the refs, one build folder and a green BUILD-CHECK.md for it.
function project(o = {}) {
  const root = mkdtempSync(join(tmpdir(), 'build-check-'))
  const put = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s) }
  const list = o.list ?? listText(o)
  put('OWNER-REGRESSIONS.md', list)
  put('npc/approval/idle.png', 'ref idle'); put('market/approval/market.png', 'ref market')
  const build = join(root, 'game-build')
  mkdirSync(join(build, 'game'), { recursive: true })
  writeFileSync(join(build, 'game', 'script.rpy'), 'label start: pass'); writeFileSync(join(build, 'game', 'idle.png'), o.buildFile ?? 'new idle pose')
  const id = manifest(build).id
  const dir = `builds/${id}`
  put(`${dir}/market.png`, 'shot market'); put(`${dir}/market-sheet.png`, 'sheet market'); put(`${dir}/beach.png`, 'shot beach'); put(`${dir}/idle.png`, 'shot idle')
  put(`${dir}/manifest.txt`, `Build: ${id}\n`)
  const scenes = o.scenes ?? [
    `| market | ${dir}/market.png | market/approval/market.png | ${dir}/market-sheet.png | pass |`,
    `| beach | ${dir}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`]
  const rows = o.rows ?? [`| OR-01 | pass | ${dir}/idle.png |`, '| OR-02 | pass | OK rows: 2 active, 0 retired |']
  const report = [`Build: ${o.buildLine ?? id}`, `Path: game-build`, `Manifest: ${dir}/manifest.txt`, 'Rows type: build', `List: ${o.listHash ?? ownerRows(list).sha8}`, '',
    '## Owner rows', '| ID | Verdict | Evidence |', '|---|---|---|', ...rows, '', '## Scenes', '| Scene | Screenshot | Ref | Sheet | Verdict |', '|---|---|---|---|---|', ...scenes, ''].join('\n')
  put(`${dir}/BUILD-CHECK.md`, report)
  return { root, build, id, dir, file: join(root, dir, 'BUILD-CHECK.md'), put, done: () => rmSync(root, { recursive: true, force: true }) }
}
const red = (p, opts = {}) => check(p.file, { root: p.root, ...opts }).problems

test('G4.1 manifest gives the same id twice and another after one byte changes; the stamp files are left out', () => {
  const p = project()
  try {
    const a = manifest(p.build), b = manifest(p.build)
    assert.match(a.id, /^[0-9a-f]{12}$/)
    assert.equal(a.id, b.id)
    assert.ok(a.lines.some((l) => /^game\/idle\.png\t\d+\t[0-9a-f]{64}$/.test(l)), a.lines.join('\n'))
    writeFileSync(join(p.build, 'game', 'build-check.json'), '{}'); writeFileSync(join(p.build, 'game', 'build-id.txt'), 'x')
    assert.equal(manifest(p.build).id, a.id, 'build-check.json and build-id.txt do not count')
    writeFileSync(join(p.build, 'game', 'script.rpy'), 'label start: pasS')
    assert.notEqual(manifest(p.build).id, a.id)
  } finally { p.done() }
})

test('G4.2 check is green on a full report and RED on each gap', () => {
  const ok = project()
  try {
    const r = check(ok.file, { root: ok.root })
    assert.deepEqual(r.problems, [])
    assert.match(r.ok, /build files not compared/, 'G4.4: without --build the OK line says so')
  } finally { ok.done() }
  const cases = [
    ['a scene of the list with no row', (d) => ({ scenes: [`| market | ${d}/market.png | market/approval/market.png | ${d}/market-sheet.png | pass |`] }), /beach.*no row/],
    ['a missing screenshot', (d) => ({ scenes: [`| market | ${d}/nope.png | market/approval/market.png | ${d}/market-sheet.png | pass |`, `| beach | ${d}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`] }), /nope\.png.*missing/],
    ['a sheet equal to the ref', (d) => ({ scenes: [`| market | ${d}/market.png | market/approval/market.png | market/approval/market.png | pass |`, `| beach | ${d}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`] }), /sheet.*same file/i],
    ['a Ref that differs from the list', (d) => ({ scenes: [`| market | ${d}/market.png | npc/approval/idle.png | ${d}/market-sheet.png | pass |`, `| beach | ${d}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`] }), /market.*Ref.*list/],
    ['a screenshot that is the Ref', (d) => ({ scenes: [`| market | market/approval/market.png | market/approval/market.png | ${d}/market-sheet.png | pass |`, `| beach | ${d}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`] }), /screenshot is the Ref/],
    ['a verdict fail', (d) => ({ scenes: [`| market | ${d}/market.png | market/approval/market.png | ${d}/market-sheet.png | fail |`, `| beach | ${d}/beach.png | none, no approved picture yet | none, no ref to stand beside | pass |`] }), /market.*verdict fail/],
    ['an n/a: row', (d) => ({ rows: [`| OR-01 | n/a: this build has no characters at all | |`, '| OR-02 | pass | OK rows: 2 active, 0 retired |'] }), /OR-01.*n\/a is never allowed in a build report/],
    ['a stale List:', () => ({ listHash: 'deadbeef' }), /older list/],
  ]
  for (const [name, mk, re] of cases) {
    const base = project(), d = base.dir; base.done()
    const p = project(mk(d))
    try { const pr = red(p); assert.ok(pr.some((x) => re.test(x)), `${name}: ${pr.join(' | ')}`) } finally { p.done() }
  }
  // a sheet that is a byte copy of the screenshot is the same picture
  const c = project()
  try { c.put(`${c.dir}/market-sheet.png`, 'shot market'); assert.ok(red(c).some((x) => /sheet.*same file/i.test(x)), red(c).join(' | ')) } finally { c.done() }
})

test('G4.3 check --build is RED when a file changed after Build: was written', () => {
  const p = project()
  try {
    assert.deepEqual(red(p, { build: p.build }), [])
    assert.doesNotMatch(check(p.file, { root: p.root, build: p.build }).ok, /not compared/)
    writeFileSync(join(p.build, 'game', 'script.rpy'), 'label start: jump end')
    assert.ok(red(p, { build: p.build }).some((x) => /changed after it was played/.test(x)), red(p, { build: p.build }).join(' | '))
  } finally { p.done() }
})

test('G4.4 check --build names an old file of an active row; a retired row is ignored', () => {
  const p = project({ buildFile: OLD })
  try {
    const pr = red(p, { build: p.build })
    assert.ok(pr.some((x) => /game\/idle\.png/.test(x) && /OR-01/.test(x) && /old file from before the fix/.test(x)), pr.join(' | '))
  } finally { p.done() }
  const q = project({ buildFile: OLD, old: sha(OLD).slice(0, 16) })
  try { assert.ok(red(q, { build: q.build }).some((x) => /OR-01/.test(x)), 'a 16-character prefix hash matches too') } finally { q.done() }
  const r = project({ buildFile: OLD, status: 'retired https://claude.ai/x#cmsg_09', rows: ['| OR-02 | pass | OK rows: 1 active, 1 retired |'] })
  try { assert.deepEqual(red(r, { build: r.build }), []) } finally { r.done() }
})

test('check --build on a missing folder is RED, not a crash', () => {
  const p = project()
  try { assert.ok(red(p, { build: join(p.root, 'nope') }).some((x) => /no such folder/.test(x))) } finally { p.done() }
})

test('G4.5 stamp writes build-check.json only on a green check', () => {
  const p = project()
  try {
    const out = join(p.build, 'build-check.json')
    const s = stamp(p.file, { root: p.root, build: p.build })
    assert.deepEqual(s.problems, [])
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).build, p.id)
    rmSync(out)
    writeFileSync(join(p.build, 'game', 'script.rpy'), 'changed')
    assert.ok(stamp(p.file, { root: p.root, build: p.build }).problems.length)
    assert.equal(existsSync(out), false, 'a red check writes no stamp')
  } finally { p.done() }
})

test('check --run runs the cmd: rows and names a failing one', () => {
  const p = project({ list: listText().replace('process.exit(0)', 'process.exit(3)') })
  try {
    assert.deepEqual(red(p), [], 'without --run no command runs')
    assert.ok(red(p, { run: true }).some((x) => /OR-02.*command failed/.test(x)))
  } finally { p.done() }
})

test('G4.6 a build hand-in from a builder or Playtester needs a green Build check:', () => {
  const p = project()
  try {
    const env = { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.root }
    const call = (text, role = 'Programmer', tool = 'mcp__hearthbot__post_message', extra = {}) => buildHandInMissing(tool, { text, ...extra }, role, env)
    assert.match(call(`Done: the build is ready\nBuild: ${p.id}`), /Build check:/, 'a Build: line')
    assert.match(call('Done: played it, files in builds/x/', 'Playtester'), /Build check:/, 'a builds/ path')
    assert.match(call('Done: game.zip is on the drive', 'Tester', 'mcp__hearthbot__message_coordinator'), /Build check:/, 'a .zip')
    assert.match(call('Done: here it is', 'Animator', 'mcp__hearthbot__post_message', { attached_outputs: [{ kind: 'file', ref: '/mnt/project-files/builds/x/game.apk' }] }), /Build check:/, 'an attached .apk')
    assert.equal(call(`Done: the build is ready\nBuild: ${p.id}\nBuild check: ${p.dir}/BUILD-CHECK.md`), null, 'a green report passes')
    p.put(`${p.dir}/market.png`, '')
    assert.match(call(`Done: the build is ready\nBuild: ${p.id}\nBuild check: ${p.dir}/BUILD-CHECK.md`), /red/, 'a red report is refused')
    assert.equal(call('Done: https://github.com/yverse-studio/claude-setup/pull/1'), null, 'a PR link passes as on main')
    assert.equal(call('Done: https://github.com/a/b/pull/3, live at https://myproj.vercel.app and https://x.web.app/'), null, 'a .app host is no build file')
    assert.equal(call('Done: https://expo.dev/accounts/a/projects/b/builds/abc'), null, 'a /builds/ URL is no build folder')
    assert.equal(call('Done: PR https://github.com/a/b/pull/3\nBuild: green, tests 40/40'), null, 'a Build: status word is no build')
    assert.match(call('**Done:** game.zip is ready'), /Build check:/, 'a bold Done: is a hand-in too')
    assert.match(call('Done: shipped\nBuild: out\\game'), /Build check:/, 'a Build: path counts')
    // gate round 1 (PR 893): a builds/ path after anything, a full stop after the archive, a bare host and a tool name
    p.put(`${p.dir}/market.png`, 'shot market')   // green again after the red-report case above
    assert.match(call('Done: files in /mnt/project-files/builds/x/'), /Build check:/, 'an absolute builds/ path')
    assert.match(call('Done: zipped at work\\builds\\x\\game'), /Build check:/, 'a Windows builds\\ path')
    assert.match(call('Done: see proj/builds/x/'), /Build check:/, 'a relative path with builds/ inside')
    assert.match(call('Done: here', 'Programmer', 'mcp__hearthbot__post_message', { attached_outputs: [{ kind: 'file', ref: '/mnt/project-files/builds/x/index.html' }] }), /Build check:/, 'an attached file below builds/')
    assert.match(call('Done: game.zip.'), /Build check:/, 'a full stop after the archive')
    assert.match(call('Done: the Windows build is out/Game.exe'), /Build check:/, 'an .exe as a path')
    assert.equal(call('Done: PR https://github.com/a/b/pull/3, live at myproj.vercel.app'), null, 'a bare .app host is no build')
    // gate round 2: the must-see and must-pass table per input (text, attached file, attached link)
    const att = (kind, ref) => call('Done: here', 'Programmer', 'mcp__hearthbot__post_message', { attached_outputs: [{ kind, ref }] })
    for (const ref of ['https://myproj.vercel.app', 'https://expo.dev/a/builds/x', 'https://x.example/game.zip']) assert.equal(att('link', ref), null, `an attached link ${ref} is no build`)
    assert.equal(att('frame', 'https://claude.ai/artifact/abc.app'), null, 'an attached frame is no build')
    for (const ref of ['/mnt/project-files/out/Game.exe', '/mnt/project-files/out/Game.app', '/mnt/project-files/game.zip', '/mnt/project-files/builds/x/index.html']) assert.match(att('file', ref), /Build check:/, `an attached file ${ref} is a build`)
    assert.equal(att('file', '/mnt/project-files/notes/plan.md'), null, 'an attached doc is no build')
    assert.equal(call('Done: PR https://github.com/a/b/pull/3 fixes the path of node.exe on Windows'), null, 'a tool name is no build')
    assert.equal(call(`Done: the build is ready\nBuild: ${p.id}\n- **Build check:** ${p.dir}/BUILD-CHECK.md (green)`), null, 'a bullet, bold label and a note after the path')
    assert.match(call(`Done: the build is ready\nBuild: abcdef123456\nBuild check: ${p.dir}/BUILD-CHECK.md`), /checked build/, 'a report of another build')
    assert.equal(call(`Done: the build is ready\nBuild: ${p.id}`, 'Reviewer'), null, 'a Reviewer is not checked here (slice 2 holds)')
    assert.equal(call(`working on it, Build: ${p.id}`), null, 'only Done: is a hand-in')
    assert.equal(buildHandInMissing('Bash', { command: 'echo Done: game.zip' }, 'Programmer', env), null)
  } finally { p.done() }
})

// #922: guards from two commits in one install (a new rule-guard beside an old team-guard crashed every pre hook of a fresh Reviewer thread).
// Cause: refresh downloads each guard from its own raw.githubusercontent URL, cached 300 s per URL (a query string does not bypass it), and
// installed every file that arrived whole, so one stale or failed file made a mixed set. The fix: global/guards.json (hashes of one commit's
// guards) is fetched with them and the guards install together or not at all; the start proof names an install that differs from its manifest.
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const team = await import('../global/team-guard.mjs')
const { GUARD_FILES } = team

const tmpDir = () => mkdtempSync(join(tmpdir(), 'guardset-'))
const body = (f, v) => `#!/usr/bin/env node\n// ${f} ${v}\n`
// A fetched entry as fetchAll returns it: the download sits in a temp file next to the installed one.
function fetched(dir, versions, manifest) {
  const out = []
  for (const f of GUARD_FILES) { const tmp = join(dir, f.replace(/\.mjs$/, ".1.new.mjs")); writeFileSync(tmp, body(f, versions[f] ?? 'v2')); out.push({ f, tmp, got: true, ok: true }) }
  if (manifest !== null) { const tmp = join(dir, 'guards.json.1.new'); writeFileSync(tmp, JSON.stringify(manifest ?? Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(body(f, versions[f] ?? 'v2'))])))); out.push({ f: 'guards.json', tmp, got: true, ok: true }) }
  return out
}

test('guard set: a download whose files match the manifest installs whole', () => {
  const dir = tmpDir()
  try {
    const set = team.vetSet(fetched(dir, {}))
    assert.ok(set.every((e) => e.got), 'every file of a consistent set is kept')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guard set: one file from another commit (a stale cached URL) drops the whole set, so no mixed install', () => {
  const dir = tmpDir()
  try {
    const fresh = fetched(dir, {}, Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(body(f, 'v2'))])))
    writeFileSync(fresh.find((e) => e.f === 'team-guard.mjs').tmp, body('team-guard.mjs', 'v1')) // the CDN served the old team-guard
    const set = team.vetSet(fresh)
    assert.ok(set.every((e) => !e.got), 'no guard and no manifest is installed from a skewed download')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guard set: a missing manifest or a missing guard installs no guard either', () => {
  const dir = tmpDir()
  try {
    assert.ok(team.vetSet(fetched(dir, {}, null)).every((e) => !e.got), 'no manifest, no guard')
    const cut = fetched(dir, {})
    cut.find((e) => e.f === 'rule-guard.mjs').got = false
    assert.ok(team.vetSet(cut).every((e) => !e.got), 'a guard that did not arrive drops the rest')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guard set: the version line names an install that differs from its manifest', () => {
  const dir = tmpDir()
  try {
    for (const f of GUARD_FILES) writeFileSync(join(dir, f), body(f, 'v2'))
    writeFileSync(join(dir, 'guards.json'), JSON.stringify(Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(readFileSync(join(dir, f), 'utf8'))]))))
    assert.match(team.guardVersion(dir), /installed\)\.$/, 'a set that matches its manifest is plain')
    writeFileSync(join(dir, 'team-guard.mjs'), body('team-guard.mjs', 'v1'))
    assert.match(team.guardVersion(dir), /MIXED install: team-guard\.mjs/, 'the changed file is named')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guard set: the committed manifest is the hash set of the guards in global/ (node scripts/guard-set.mjs)', () => {
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'global/guards.json'), 'utf8')), team.guardSetManifest((f) => readFileSync(join(root, 'global', f), 'utf8')))
})

test('rule guard: a team-guard that predates the set check beside this rule-guard is named in the start proof', async () => {
  const dir = tmpDir()
  const bin = tmpDir()
  const path = process.env.PATH
  try {
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 22\n', { mode: 0o755 }) // no network: fillMissing's download of the boot files fails fast
    process.env.PATH = `${bin}:${path}`
    for (const f of GUARD_FILES) cpSync(join(root, 'global', f), join(dir, f))
    const old = join(dir, 'team-guard.mjs')
    writeFileSync(old, readFileSync(old, 'utf8').replace('export const guardSetManifest', 'const guardSetManifestOff'))
    const rule = await import(pathToFileURL(join(dir, 'rule-guard.mjs')).href)
    assert.match(await rule.guardLine(), /MIXED install: team-guard\.mjs is older than rule-guard\.mjs/)
  } finally { process.env.PATH = path; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

// Gate round 1 (#923), moved to the mirror by #880: the plugin root is the source now; the set check runs through mirror itself, and a guard
// that fails its own check keeps every installed guard in place.
function pluginRoot(serve, manifest) {
  const src = tmpDir()
  const extra = ['git-hooks/pre-push', 'agents-sync.sh', 'skill-overrides.mjs', ...team.RUN_FROM_ROOT]
  for (const f of extra) { mkdirSync(dirname(join(src, f)), { recursive: true }); cpSync(join(root, 'global', f), join(src, f)) }
  for (const f of GUARD_FILES) writeFileSync(join(src, f), serve(f))
  const extras = Object.fromEntries(extra.map((f) => [f, team.setHash(readFileSync(join(src, f), 'utf8'))]))
  writeFileSync(join(src, 'guards.json'), JSON.stringify({ ...(manifest ?? Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(serve(f))]))), ...extras }))
  return src
}
function mirrorWith(serve, installed = 'old', manifest) {
  const dir = tmpDir()
  const src = pluginRoot(serve, manifest)
  try {
    for (const f of GUARD_FILES) writeFileSync(join(dir, f), body(f, installed))
    team.mirror(dir, src, readFileSync(join(src, 'guards.json'), 'utf8')) // #946: the root's manifest stands in for main's
    return { files: Object.fromEntries(GUARD_FILES.map((f) => [f, readFileSync(join(dir, f), 'utf8')])), manifest: existsSync(join(dir, 'guards.json')) }
  } finally { for (const d of [dir, src]) rmSync(d, { recursive: true, force: true }) }
}

test('guard set: the mirror keeps every guard old when the manifest is new and one guard of the root is still old', () => {
  const stale = 'rule-guard.mjs'
  const man = Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(body(f, 'new'))]))
  const r = mirrorWith((f) => body(f, f === stale ? 'old' : 'new'), 'old', man)
  for (const f of GUARD_FILES) assert.equal(r.files[f], body(f, 'old'), `${f} stays old`)
  assert.equal(r.manifest, false, 'no manifest is installed from a skewed root')
})

test('guard set: a consistent root installs every guard and the manifest, a guard that fails node --check installs none', () => {
  const ok = mirrorWith((f) => body(f, 'new'))
  assert.ok(GUARD_FILES.every((f) => ok.files[f] === body(f, 'new')) && ok.manifest, 'a whole set installs')
  const bad = mirrorWith((f) => (f === 'card-render.mjs' ? '#!/usr/bin/env node\nthis is ( not js\n' : body(f, 'new')))
  assert.ok(GUARD_FILES.every((f) => bad.files[f] === body(f, 'old')), 'one guard that does not parse keeps all six others old too')
  assert.equal(bad.manifest, false)
})

test('guard set: a manifest that is JSON null is no manifest (version line and refresh stay soft)', () => {
  const dir = tmpDir()
  try {
    for (const f of GUARD_FILES) writeFileSync(join(dir, f), body(f, 'v2'))
    writeFileSync(join(dir, 'guards.json'), 'null')
    assert.match(team.guardVersion(dir), /installed\)\.$/)
    const tmp = join(dir, 'm.new'); writeFileSync(tmp, 'null')
    assert.ok(team.vetSet([{ f: 'guards.json', tmp, got: true, ok: true }]).every((e) => !e.got))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// Gate round 2 (#923): the vetted guards rename back to back; install runs no second node --check on them (a second check cost ~150 ms inside the rename window and could skip one guard).
test('guard set: each guard is node --checked once per mirror, so the renames follow each other directly', () => {
  if (process.platform === 'win32') return
  const dir = tmpDir()
  const bin = tmpDir()
  const src = pluginRoot((f) => body(f, 'new'))
  const opts = process.env.NODE_OPTIONS
  try {
    const log = join(bin, 'checks.log')
    writeFileSync(join(bin, 'count.cjs'), `if (process.execArgv.includes('--check')) require('node:fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(1).join(' ') + '\\n')\n`)
    for (const f of GUARD_FILES) writeFileSync(join(dir, f), body(f, 'old'))
    process.env.NODE_OPTIONS = `--require ${join(bin, 'count.cjs')}`
    assert.equal(team.mirror(dir, src, readFileSync(join(src, 'guards.json'), 'utf8')), true)
    assert.ok(GUARD_FILES.every((f) => readFileSync(join(dir, f), 'utf8') === body(f, 'new')), 'all seven install')
    const checked = readFileSync(log, 'utf8').trim().split('\n')
    // skill-overrides.mjs is no guard: install checks it after the guard renames, outside their window
    assert.equal(checked.filter((l) => GUARD_FILES.some((f) => l.includes(f.replace('.mjs', '')))).length, GUARD_FILES.length, `one check per guard, none again at install: ${checked.join('; ')}`)
  } finally { if (opts === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = opts; for (const d of [dir, bin, src]) rmSync(d, { recursive: true, force: true }) }
})

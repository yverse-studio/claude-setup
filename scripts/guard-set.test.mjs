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
    writeFileSync(join(dir, 'guards.json'), JSON.stringify(team.guardSetManifest((f) => readFileSync(join(dir, f), 'utf8'))))
    assert.match(team.guardVersion(dir), /installed\)\.$/, 'a set that matches its manifest is plain')
    writeFileSync(join(dir, 'team-guard.mjs'), body('team-guard.mjs', 'v1'))
    assert.match(team.guardVersion(dir), /MIXED install: team-guard\.mjs/, 'the changed file is named')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guard set: the committed manifest is the hash set of the guards in global/ (node scripts/sync-cloud-setup.mjs)', () => {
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

// Gate round 1 (#923): the set check runs through refresh itself, and a guard that fails its own check keeps every installed guard in place.
function refreshWith(serve, installed = 'old') {
  const dir = tmpDir()
  const bin = tmpDir()
  const path = process.env.PATH
  try {
    const man = Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(serve(f))]))
    writeFileSync(join(bin, 'manifest.json'), JSON.stringify(man))
    for (const f of GUARD_FILES) { writeFileSync(join(bin, `${f}.srv`), serve(f)); writeFileSync(join(dir, f), body(f, installed)) }
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nrc=0\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3; mkdir -p "$(dirname "$out")"\n    case "$url" in *global/guards.json) cp "$(dirname "$0")/manifest.json" "$out" ;; *global/*.mjs) cp "$(dirname "$0")/$(basename "$url").srv" "$out" ;; *) rc=22 ;; esac\n  else shift; fi\ndone\nexit $rc\n', { mode: 0o755 })
    process.env.PATH = `${bin}:${path}`
    team.refresh(dir)
    return { files: Object.fromEntries(GUARD_FILES.map((f) => [f, readFileSync(join(dir, f), 'utf8')])), manifest: existsSync(join(dir, 'guards.json')) }
  } finally { process.env.PATH = path; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
}

test('guard set: refresh keeps every guard old when the manifest is new and one served guard is still old', () => {
  if (process.platform === 'win32') return
  const stale = 'rule-guard.mjs'
  const served = (f) => body(f, f === stale ? 'old' : 'new')
  const dir = tmpDir()
  const bin = tmpDir()
  const path = process.env.PATH
  try {
    // the manifest names the new rule-guard; the CDN still serves the old one
    const man = Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(body(f, 'new'))]))
    writeFileSync(join(bin, 'manifest.json'), JSON.stringify(man))
    for (const f of GUARD_FILES) { writeFileSync(join(bin, `${f}.srv`), served(f)); writeFileSync(join(dir, f), body(f, 'old')) }
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3; mkdir -p "$(dirname "$out")"\n    case "$url" in *global/guards.json) cp "$(dirname "$0")/manifest.json" "$out" ;; *global/*.mjs) cp "$(dirname "$0")/$(basename "$url").srv" "$out" ;; esac\n  else shift; fi\ndone\nexit 22\n', { mode: 0o755 })
    process.env.PATH = `${bin}:${path}`
    team.refresh(dir)
    for (const f of GUARD_FILES) assert.equal(readFileSync(join(dir, f), 'utf8'), body(f, 'old'), `${f} stays old`)
    assert.equal(existsSync(join(dir, 'guards.json')), false, 'no manifest is installed from a skewed download')
  } finally { process.env.PATH = path; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

test('guard set: a consistent download installs every guard and the manifest, a guard that fails node --check installs none', () => {
  if (process.platform === 'win32') return
  const ok = refreshWith((f) => body(f, 'new'))
  assert.ok(GUARD_FILES.every((f) => ok.files[f] === body(f, 'new')) && ok.manifest, 'a whole set installs')
  const bad = refreshWith((f) => (f === 'card-render.mjs' ? '#!/usr/bin/env node\nthis is ( not js\n' : body(f, 'new')))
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
test('guard set: each guard is node --checked once per refresh, so the renames follow each other directly', () => {
  if (process.platform === 'win32') return
  const dir = tmpDir()
  const bin = tmpDir()
  const path = process.env.PATH
  const opts = process.env.NODE_OPTIONS
  try {
    const log = join(bin, 'checks.log')
    writeFileSync(join(bin, 'count.cjs'), `if (process.execArgv.includes('--check')) require('node:fs').appendFileSync(${JSON.stringify(log)}, 'x\\n')\n`)
    writeFileSync(join(bin, 'manifest.json'), JSON.stringify(Object.fromEntries(GUARD_FILES.map((f) => [f, team.setHash(body(f, 'new'))]))))
    for (const f of GUARD_FILES) { writeFileSync(join(bin, `${f}.srv`), body(f, 'new')); writeFileSync(join(dir, f), body(f, 'old')) }
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  if [ "$1" = "-o" ]; then out="$2"; url="$3"; shift 3; mkdir -p "$(dirname "$out")"\n    case "$url" in *global/guards.json) cp "$(dirname "$0")/manifest.json" "$out" ;; *global/*.mjs) cp "$(dirname "$0")/$(basename "$url").srv" "$out" ;; esac\n  else shift; fi\ndone\nexit 0\n', { mode: 0o755 })
    process.env.PATH = `${bin}:${path}`
    process.env.NODE_OPTIONS = `--require ${join(bin, 'count.cjs')}`
    team.refresh(dir)
    assert.ok(GUARD_FILES.every((f) => readFileSync(join(dir, f), 'utf8') === body(f, 'new')), 'all seven install')
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, GUARD_FILES.length, 'one check per guard, none again at install')
  } finally { process.env.PATH = path; if (opts === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = opts; for (const d of [dir, bin]) rmSync(d, { recursive: true, force: true }) }
})

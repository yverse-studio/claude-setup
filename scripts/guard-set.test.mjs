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
  for (const f of GUARD_FILES) { const tmp = join(dir, `${f}.1.new`); writeFileSync(tmp, body(f, versions[f] ?? 'v2')); out.push({ f, tmp, got: true, ok: true }) }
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

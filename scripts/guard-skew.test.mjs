// A guard copy whose team-guard.mjs is older than its rule-guard.mjs (a cached environment, a half-synced install) must not lock a thread:
// the pre hook fails closed on a crash, so one missing export would block every call of every fresh thread (PR 921's Reviewer, 2026-12-06).
// Run: node --test scripts/guard-skew.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const OPUS = readFileSync(join(root, 'docs', 'TEAMS.md'), 'utf8').match(/claude-opus-[\d-]+/)[0] // the id lives in TEAMS.md's Models line, never copied here
const SPAWN = `<wake reason="spawn"><relay><note>Role: Reviewer · Kit: setup · Size: M
Model: ${OPUS}
Item: #921
Plan: #714
Acceptance: gate
Threads: list_threads checked: none
Prior art: x -> adopt, because y
Skills: .claude/skills/operator/roles/reviewer.md
Gate: n/a
Done when: verdict posted
Stop when: 3 rounds
Start: read MEMORY.md</note></relay></wake>`

// a fresh session id per run: the start check runs once per session
test('a team-guard without TEMPLATE_HASHES does not crash the start check: the call is not blocked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skew-'))
  const g = join(dir, 'global')
  mkdirSync(g)
  for (const f of readdirSync(join(root, 'global')).filter((x) => x.endsWith('.mjs'))) cpSync(join(root, 'global', f), join(g, f))
  cpSync(join(root, 'docs'), join(dir, 'docs'), { recursive: true })
  const old = readFileSync(join(g, 'team-guard.mjs'), 'utf8').split('\n').filter((l) => !l.startsWith('export const TEMPLATE_HASHES')).join('\n')
  writeFileSync(join(g, 'team-guard.mjs'), old) // what an older team-guard looks like
  const transcript = join(dir, 't.jsonl')
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: SPAWN } })}\n`)
  const r = spawnSync(process.execPath, [join(g, 'rule-guard.mjs'), 'pre'], { input: JSON.stringify({ cwd: dir, session_id: randomUUID(), transcript_path: transcript, tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf') } })
  assert.doesNotMatch(r.stderr, /guard crashed/, r.stderr.slice(0, 300))
})

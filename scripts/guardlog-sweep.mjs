// #879: live guard tests run the real hooks, which append to <tmpdir>/claude-setup-guardlog-<session>.jsonl.
// Calling this in a test file points tmpdir() and rule-guard's sessionFile() (this process and every child it spawns) at a private folder and
// removes the folder afterwards: nothing the tests write is left behind, and a live session's files in the
// real tmpdir are never touched.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'

export function sweepGuardLogs() {
  const own = mkdtempSync(join(tmpdir(), 'guardtests-'))
  for (const k of ['TMPDIR', 'TEMP', 'TMP', 'CLAUDE_SETUP_TMP']) process.env[k] = own
  after(() => rmSync(own, { recursive: true, force: true }))
  return own
}

// Tests that put a shell-script stub (claude, git, curl) first on PATH. Windows finds no such stub and starts the real tool: a real
// `claude plugin install` reads USERPROFILE, not the test's HOME, so it would change the person's own plugins (#1060).
// Both locks: the test is skipped there, and the runner refuses, so a new test that forgets the skip starts nothing.
import { spawnSync } from 'node:child_process'

export const NEEDS_STUBS = { skip: process.platform === 'win32' && 'its stubs are shell scripts, Windows would run the real tools (#1060)' }
export function runStubbed(script, options, platform = process.platform) {
  if (platform === 'win32') throw new Error(`${script} is not started on Windows: its stubs would not be found (#1060)`)
  return spawnSync('bash', [script], options)
}

// #879: live guard tests run the real hooks, which append to tmpdir()/claude-setup-guardlog-<session>.jsonl.
// Registering this in a test file removes every such log the run created, so none is left behind.
import { readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'

export function sweepGuardLogs() {
  const started = Date.now() - 1000
  after(() => {
    for (const f of readdirSync(tmpdir())) {
      if (!/^claude-setup-guardlog-.*\.jsonl$/.test(f)) continue
      try { if (statSync(join(tmpdir(), f)).mtimeMs >= started) rmSync(join(tmpdir(), f), { force: true }) } catch { /* already gone */ }
    }
  })
}

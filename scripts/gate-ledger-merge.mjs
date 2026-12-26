#!/usr/bin/env node
// Carry the rounds of a second gate ledger folder over into the one the counter reads (#1056).
//   node scripts/gate-ledger-merge.mjs --from <folder> --into <folder> [--dry]
// On the Windows laptop: --from C:\mnt\project-files\gate --into %USERPROFILE%\.claude\claude-setup\gate.
// Run it by hand when no gate round is running. Per asset the higher round wins: the rounds of both ledgers are joined by round number,
// a real round beats an imported placeholder (init), director, card, picture and waive are kept from either side, and the file that is
// overwritten is first copied to <into>/merge-backup-<time>/. It reads and writes the ledger files only; the counter itself is not touched.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const realRound = (r) => r && r.at !== 'imported' && r.score !== null && r.score !== undefined
export function mergeLedgers(into, from) {
  const byN = new Map()
  for (const r of [...into.rounds, ...from.rounds]) {
    const have = byN.get(r.n)
    if (!have || (!realRound(have) && realRound(r))) byN.set(r.n, r)
  }
  const rounds = [...byN.values()].sort((a, b) => a.n - b.n)
  const pick = (k) => (into[k] ?? null) ?? (from[k] ?? null)
  return { ...from, ...into, rounds, important: !!(into.important || from.important), passed: rounds.some((r) => r.pass),
    director: pick('director'), card: pick('card'), picture: pick('picture'), waived: pick('waived') }
}

export function mergeFolders(from, into, { dry = false, now = new Date() } = {}) {
  if (resolve(from) === resolve(into)) throw new Error('--from and --into are the same folder')
  const report = []
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  for (const name of readdirSync(from).filter((f) => f.endsWith('.json'))) {
    const src = JSON.parse(readFileSync(join(from, name), 'utf8')), dst = join(into, name)
    const last = (l) => Math.max(0, ...l.rounds.map((r) => r.n))
    if (!existsSync(dst)) { report.push(`${name}: new, rounds 0 -> ${last(src)}`); if (!dry) { mkdirSync(into, { recursive: true }); writeFileSync(dst, `${JSON.stringify(src, null, 2)}\n`) } continue }
    const cur = JSON.parse(readFileSync(dst, 'utf8')), merged = mergeLedgers(cur, src)
    report.push(`${name}: round ${last(cur)} -> ${last(merged)}${JSON.stringify(merged) === JSON.stringify(cur) ? ' (unchanged)' : ''}`)
    if (!dry && JSON.stringify(merged) !== JSON.stringify(cur)) {
      const bak = join(into, `merge-backup-${stamp}`)
      mkdirSync(bak, { recursive: true }); copyFileSync(dst, join(bak, name))
      writeFileSync(`${dst}.tmp`, `${JSON.stringify(merged, null, 2)}\n`); renameSync(`${dst}.tmp`, dst)
    }
  }
  return report
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const a = process.argv.slice(2), flag = (n) => { const i = a.indexOf(n); return i < 0 ? null : a[i + 1] }
  const from = flag('--from'), into = flag('--into')
  if (!from || !into) { console.error('usage: node scripts/gate-ledger-merge.mjs --from <folder> --into <folder> [--dry]'); process.exit(1) }
  try { for (const line of mergeFolders(from, into, { dry: a.includes('--dry') })) console.log(line) } catch (e) { console.error(`gate-ledger-merge: ${e.message}`); process.exit(2) }
}

#!/usr/bin/env node
// Carry the rounds of a second gate ledger folder over into the one the counter reads (#1056).
//   node scripts/gate-ledger-carry.mjs --from <folder> --into <folder> [--dry]
// Run it by hand when no gate round is running. No counted round is dropped: a round is the same only with the same time and score. Rounds keep
// their numbers when those are free and in time order, else all are numbered anew by time. Director, card, picture and waive are kept from either
// side (the newer one). The file that is overwritten is first copied to <into>/merge-backup-<time>/; the carried files move to
// <from>/carried-<time>/, so the status warning ends. It touches ledger files only, never the counter.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const isReal = (r) => r.at !== 'imported' // a "Gate fail" without a number has score null and is still a counted round; init writes at: imported
const key = (r) => `${r.at}|${r.score}`
const byTime = (a, b) => Date.parse(a.at) - Date.parse(b.at)
export function mergeLedgers(into, from) {
  const sides = [into, from], real = [...new Map([...from.rounds, ...into.rounds].filter(isReal).map((r) => [key(r), r])).values()].sort(byTime)
  let rounds
  if (real.every((r, i) => !i || r.n > real[i - 1].n)) { // free numbers in time order: they stand, imported rounds fill the rest
    const byN = new Map([...sides.flatMap((l) => l.rounds.filter((r) => !isReal(r))), ...real].map((r) => [r.n, r]))
    rounds = [...byN.values()].sort((a, b) => a.n - b.n)
  } else { // imported rounds ran before the first counted one of their side; those the other side counted are not taken twice
    const lead = Math.max(0, ...sides.map((l, i) => {
      const first = l.rounds.filter(isReal).sort(byTime)[0], other = sides[1 - i].rounds.filter(isReal)
      return l.rounds.filter((r) => !isReal(r)).length - other.filter((r) => !first || byTime(r, first) < 0).length
    }))
    rounds = [...Array.from({ length: lead }, () => ({ score: null, pass: false, at: 'imported' })), ...real].map((r, i) => ({ ...r, n: i + 1 }))
  }
  // a director or card names a round: it follows that round to its new number
  const moved = (l, x) => { const r = x && l.rounds.find((y) => y.n === x.round && isReal(y)); return r ? { ...x, round: rounds.find((y) => key(y) === key(r)).n } : x ?? null }
  const pick = (k) => { const [a, b] = sides.map((l) => moved(l, l[k])); return a && b ? (byTime(a, b) < 0 ? b : a) : a ?? b }
  return { ...from, ...into, rounds, important: !!(into.important || from.important), passed: rounds.some((r) => r.pass),
    director: pick('director'), card: pick('card'), picture: pick('picture'), waived: pick('waived') }
}

export function mergeFolders(from, into, { dry = false, now = new Date() } = {}) {
  if (resolve(from) === resolve(into)) throw new Error('--from and --into are the same folder')
  const report = []
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const names = readdirSync(from).filter((f) => f.endsWith('.json'))
  for (const name of names) {
    const src = JSON.parse(readFileSync(join(from, name), 'utf8')), dst = join(into, name)
    const last = (l) => Math.max(0, ...l.rounds.map((r) => r.n))
    if (!existsSync(dst)) { report.push(`${name}: new, rounds 0 -> ${last(src)}`); if (!dry) { mkdirSync(into, { recursive: true }); writeFileSync(dst, `${JSON.stringify(src, null, 2)}\n`) } continue }
    const cur = JSON.parse(readFileSync(dst, 'utf8')), merged = mergeLedgers(cur, src)
    const anew = [cur, src].some((l) => l.rounds.some((r) => isReal(r) && merged.rounds.find((x) => key(x) === key(r)).n !== r.n))
    report.push(`${name}: round ${last(cur)} -> ${last(merged)}${JSON.stringify(merged) === JSON.stringify(cur) ? ' (unchanged)' : anew ? `, numbered anew by time: ${merged.rounds.map((r) => `${r.n} = ${r.score ?? 'no score'}`).join(', ')}` : ''}`)
    if (!dry && JSON.stringify(merged) !== JSON.stringify(cur)) {
      const bak = join(into, `merge-backup-${stamp}`)
      mkdirSync(bak, { recursive: true }); copyFileSync(dst, join(bak, name))
      writeFileSync(`${dst}.tmp`, `${JSON.stringify(merged, null, 2)}\n`); renameSync(`${dst}.tmp`, dst)
    }
  }
  if (!dry && names.length) { // every ledger is in <into> now
    const done = join(from, `carried-${stamp}`)
    mkdirSync(done, { recursive: true })
    for (const name of names) renameSync(join(from, name), join(done, name))
  }
  return report
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const a = process.argv.slice(2), flag = (n) => { const i = a.indexOf(n); return i < 0 ? null : a[i + 1] }
  const from = flag('--from'), into = flag('--into')
  if (!from || !into) { console.error('usage: node scripts/gate-ledger-carry.mjs --from <folder> --into <folder> [--dry]'); process.exit(1) }
  try { for (const line of mergeFolders(from, into, { dry: a.includes('--dry') })) console.log(line) } catch (e) { console.error(`gate-ledger-carry: ${e.message}`); process.exit(2) }
}

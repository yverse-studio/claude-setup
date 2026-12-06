#!/usr/bin/env node
// #869 Build check (gate.md, Build check): the played build beside the approved references, old files refused.
//   manifest <build dir> [--out <file>]   path, size and sha256 per file; the id is the first 12 of the sha256 over the sorted lines
//                                         (build-check.json and build-id.txt are left out; --out may not lie inside the build)
//   check <BUILD-CHECK.md> --root <project files> [--build <dir>] [--run]
//                                         every scene of the list's ## Build scenes has a row with screenshot, Ref and sheet, verdict pass;
//                                         the rows block is green at stage gate with type build; --build recomputes the id and refuses a file
//                                         whose sha256 stands in an active row's Old files; --run runs the cmd: rows (from the current folder)
//   stamp <BUILD-CHECK.md> --root <project files> --build <dir> [--run]
//                                         writes <build dir>/build-check.json only when check --build is green
// Each prints OK or RED lines and exits 1 on any RED. --root falls back to CLAUDE_SETUP_PROJECT_FILES.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCheckFile } from '../global/rule-guard.mjs'
import { runOwnerRows } from './pipeline-gates.mjs'

const SKIP = new Set(['build-check.json', 'build-id.txt'])
const sha256 = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')

export function manifest(dir) {
  const files = []
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else if (e.isFile() && !SKIP.has(e.name)) files.push(f) } }
  walk(dir)
  const lines = files.map((f) => ({ f, rel: relative(dir, f).split(sep).join('/') })).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    .map(({ f, rel }) => `${rel}\t${statSync(f).size}\t${sha256(f)}`)
  const id = createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 12)
  return { id, lines }
}

export function check(file, { root, build, run = false, exec } = {}) {
  const roots = [root ?? process.env.CLAUDE_SETUP_PROJECT_FILES].filter(Boolean).map((r) => resolve(r))
  if (!roots.length) return { problems: ['--root <project files folder> is needed (it holds OWNER-REGRESSIONS.md)'], ok: '' }
  const { problems, list, id } = buildCheckFile(resolve(file), roots)
  if (!list) return { problems, ok: '' }
  if (build && !existsSync(resolve(build))) problems.push(`--build ${build}: no such folder`)
  else if (build) {
    const m = manifest(resolve(build))
    if (m.id !== id) problems.push(`Build: ${id || '(none)'}, but the build folder is now ${m.id}: the build changed after it was played; play it again`)
    for (const row of list.active) {
      const hashes = String(row.old).toLowerCase().split(/[\s,;]+/).filter((h) => /^[0-9a-f]{12,64}$/.test(h))
      for (const l of m.lines) { const [path, , h] = l.split('\t'); const hit = hashes.find((x) => h.startsWith(x)); if (hit) problems.push(`${path}: old file from before the fix of ${row.id} (sha256 ${hit.slice(0, 12)} is in its Old files)`) }
    }
  }
  if (run) problems.push(...runOwnerRows(list.active, process.cwd(), exec))
  const cmds = list.active.filter((r) => r.kind === 'cmd').length
  const ok = `${list.scenes.length} scenes, ${list.active.length} active rows, list ${list.sha8}, build ${id}${build ? ', build files compared' : ', build files not compared'}${run ? `, ${cmds} commands run` : ''}`
  return { problems, ok }
}

export function stamp(file, { root, build, run = false, exec } = {}) {
  if (!build) return { problems: ['--build <dir> is needed: the stamp names the build it checked'], ok: '' }
  const r = check(file, { root, build, run, exec })
  if (r.problems.length) return r
  const { id } = manifest(resolve(build))
  writeFileSync(join(resolve(build), 'build-check.json'), `${JSON.stringify({ build: id, report: resolve(file), checked: new Date().toISOString() }, null, 2)}\n`)
  return { problems: [], ok: `${r.ok}, stamp written` }
}

function main([cmd, ...args]) {
  const at = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }
  const target = args[0]
  if (!['manifest', 'check', 'stamp'].includes(cmd) || !target) { console.error('usage: build-check.mjs manifest <build dir> [--out <file>] | check|stamp <BUILD-CHECK.md> --root <project files> [--build <dir>] [--run]'); return 2 }
  if (cmd === 'manifest') {
    const out = at('--out')
    if (out && !relative(resolve(target), resolve(out)).startsWith('..')) { console.log(`RED --out ${out} lies inside the build and would change its id`); return 1 }
    const m = manifest(resolve(target))
    if (out) writeFileSync(out, `Build: ${m.id}\n${m.lines.join('\n')}\n`)
    console.log(`OK manifest ${m.id}: ${m.lines.length} files${out ? `, written to ${out}` : ''}`)
    return 0
  }
  const r = (cmd === 'check' ? check : stamp)(target, { root: at('--root'), build: at('--build'), run: args.includes('--run') })
  for (const p of r.problems) console.log(`RED ${p}`)
  console.log(r.problems.length ? `RESULT RED ${cmd}: ${r.problems.length} problem(s)` : `OK ${cmd}: ${r.ok}`)
  return r.problems.length ? 1 : 0
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))

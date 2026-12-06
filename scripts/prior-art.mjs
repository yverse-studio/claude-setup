#!/usr/bin/env node
// The prior-art list of a plan, its carried-over steps, and the lock before an expensive step (yskills 2026-11-30: planners and
// builders rebuilt instead of reusing proven recipes and dropped proven steps when a recipe changed).
// Homes of the rules: the list and the carried-over steps .claude/skills/operator/roles/planner.md (Prior art first); the lock
// .claude/skills/operator/gate.md (Lock before an expensive step); the runner refusal docs/pc-claude-user.md (Long laptop jobs).
//   node scripts/prior-art.mjs plan <PLAN.md>   |   node scripts/prior-art.mjs lock <LOCK.md>
// Prints `PRIOR-ART OK <file>` (exit 0) or `PRIOR-ART RED <file>` and one problem per line (exit 1).
import { readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pregateCheck } from '../global/rule-guard.mjs'
import { inputsProblems } from './pipeline-gates.mjs'

const isFile = (p) => { try { return statSync(p).isFile() } catch { return false } } // a folder is not a picture
const PLACEHOLDER = /<[a-z](?:[^<>\n]*[^<>\s])?>|<[a-z][\w -]*[ \t]>(?=[ \t]*$|[.,;:)])/i // a template slot like <why>, <the why> or <why >; `stride <2 m` and `<limit, needs >limit` are real text
const section = (text, name) => {
  const m = new RegExp(`^##[ \\t]+${name}[ \\t]*$`, 'im').exec(text)
  if (!m) return null
  const rest = text.slice(m.index + m[0].length)
  const end = rest.search(/^#{1,6}[ \t]/m)
  return end < 0 ? rest : rest.slice(0, end)
}
const BULLET = /^[-*][ \t]/
// Rows are bullets; an indented line right under a bullet is its wrapped continuation. `stray` are the other non-empty lines.
const KEY = (k) => new RegExp(`^[ \\t>*_-]*${k}:`, 'i') // a key line in any dress: `Replaces:`, `**Replaces:**`, `- Replaces:`, `> Replaces:`
// An indented line with a pipe of its own is a second hit or step, not a wrap, whatever its verdict spells (a guard that lists accepted
// spellings fails open on the next one). A pipe inside (...), [...] or `...` stays in the why: `bakes itself (cache | disk)`.
// Carried over is strict: always. Prior art: when the row above has a verdict (a pipe) or is `none found`; a source wrapped
// before its verdict still joins its row.
const barePipe = (l) => l.replace(/\([^()]*\)|\[[^\[\]]*\]|`[^`]*`/g, '').includes('|')
const ownLine = (l, above, steps) => barePipe(l) && (steps || above.includes('|') || /^none found\b/i.test(above))
const split = (body, skip = () => false, steps = false) => {
  const rows = [], stray = []
  let open = false // a wrapped line joins only the bullet right above it, never across a blank line
  for (const raw of body.split('\n')) {
    const l = raw.trim()
    if (!l) { open = false; continue }
    if (/^<!--.*-->$/.test(l) || skip(l)) continue
    const header = KEY('Replaces').test(l) && !(steps && l.includes('|')) // under Carried over a `Replaces:` bullet with a verdict is a step
    if (BULLET.test(l) && !header) { rows.push(l.replace(/^[-*][ \t]+/, '')); open = true }
    else if (/^[ \t]/.test(raw) && open && !header && !ownLine(l, rows[rows.length - 1], steps)) rows[rows.length - 1] += ` ${l}`
    else if (!header) stray.push(l)
  }
  return { rows, stray }
}
const why = (s) => s.trim().split(/\s+/).filter(Boolean).length >= 2 && !PLACEHOLDER.test(s)

// The plan's `## Prior art` list: a Searched line (files and keywords), then one row per hit: `<source> | reuse 1:1` or
// `<source> | not reused: <why>`; no hit at all is one row `none found`. A plan that names `Replaces: <recipe>` also has
// `## Carried over`: one row per step of the old recipe, `<step> | kept` or `<step> | dropped: <why>`.
export function planProblems(text) {
  const out = []
  const body = section(text, 'Prior art')
  if (body === null) return ['no `## Prior art` section: a plan without its prior-art list is not a plan (planner.md, Prior art first)']
  const searched = /^[ \t*_]*Searched:[ \t*_]*(.+?)[ \t]+for[ \t]+(.+)$/im.exec(body)
  if (!searched || PLACEHOLDER.test(searched[0]) || !searched[1].trim() || !searched[2].trim()) out.push('no `Searched: <files> for <keywords>` line under ## Prior art (the files grepped and the task keywords, every project language)')
  const { rows: hits, stray } = split(body, (l) => KEY('Searched').test(l))
  for (const l of stray) out.push(`line "${l}" under ## Prior art is not a \`- \` bullet: every hit is one bullet row`)
  if (!hits.length) out.push('## Prior art has no rows: one per hit (`<source> | reuse 1:1` or `<source> | not reused: <why>`), or one row `none found`')
  const none = hits.filter((h) => /^none found\b/i.test(h))
  if (none.length && hits.length > 1) out.push('`none found` stands alone; with hits, every hit gets its own row')
  for (const h of hits.filter((x) => !/^none found\b/i.test(x))) {
    const [src, ...tail] = h.split('|')
    const verdict = tail.join('|').trim()
    if (!src.trim() || PLACEHOLDER.test(src)) out.push(`row "${h}" names no source (path:line, a doc section or a gate verdict)`)
    if (/^reuse 1:1\b/i.test(verdict)) continue
    const nr = /^not reused:(.*)$/i.exec(verdict)
    if (!nr) out.push(`row "${h}" ends with neither \`| reuse 1:1\` nor \`| not reused: <why>\``)
    else if (!why(nr[1])) out.push(`row "${h}" says not reused without a why`)
  }
  const replaces = /^[ \t>*_-]*Replaces:[ \t*_]*(\S.*)$/im.exec(text)?.[1].trim()
  if (replaces && !/^none\b/i.test(replaces)) {
    const carried = section(text, 'Carried over')
    const { rows: steps, stray: loose } = carried === null ? { rows: [], stray: [] } : split(carried, undefined, true)
    for (const l of loose) out.push(`line "${l}" under ## Carried over is not a \`- \` bullet: every old step is one bullet row`)
    if (!steps.length) out.push('the plan names `Replaces:` and has no `## Carried over` rows: every step of the old recipe, `<step> | kept` or `<step> | dropped: <why>`')
    for (const s of steps) {
      const step = s.split('|')[0].trim()
      if (!step || PLACEHOLDER.test(step)) out.push(`carried-over row "${s}" names no step of the old recipe`)
      const verdict = s.split('|').slice(1).join('|').trim()
      if (/^kept\b/i.test(verdict)) continue
      const d = /^dropped:(.*)$/i.exec(verdict)
      if (!d) out.push(`carried-over row "${s}" ends with neither \`| kept\` nor \`| dropped: <why>\``)
      else if (!why(d[1])) out.push(`carried-over row "${s}" is dropped without a why`)
    }
  }
  return out
}

// The lock file before an expensive step (gate.md, Lock before an expensive step): `Lock: PASS`, `Reference:` and `Sheet:`
// (the side-by-side sheet) as files that exist, `Gate:` the verdict's link or path, and (#910) `Inputs: <plan>`, whose `## Inputs` are checked
// (pipeline-gates.mjs inputs; paths from inputsRoot, STUDIO_ROOT or the plan's folder), or `Inputs: none, <why>`. base: the folder relative paths start from.
export function lockProblems(text, { base = '.', exists = isFile, inputsRoot = process.env.STUDIO_ROOT } = {}) {
  const out = []
  const field = (k) => new RegExp(`^[ \\t>*_-]*${k}:(?:\\*\\*|__)?[ \\t]*(.+)$`, 'im').exec(text)?.[1].trim() ?? ''
  if (!/^[ \t>*_-]*Lock:(?:\*\*|__)?[ \t]*PASS[ \t*_]*$/im.test(text)) out.push('no `Lock: PASS` line: the gate has not passed the side-by-side compare')
  else if (/^[ \t>*_-]*Lock:(?!(?:\*\*|__)?[ \t]*PASS[ \t*_]*$)(?:\*\*|__)?[ \t]*\S/im.test(text)) out.push('a second `Lock:` line that is not PASS (Lock: FAIL or similar): one lock file holds one verdict')
  const same = (a, b) => a && b && normalize(a) === normalize(b)
  if (same(field('Reference'), field('Sheet'))) out.push('Reference: and Sheet: name the same file: the sheet puts the result beside the reference')
  for (const k of ['Reference', 'Sheet']) {
    const v = field(k)
    if (!v || PLACEHOLDER.test(v)) { out.push(`no \`${k}:\` path`); continue }
    if (/^https?:\/\//i.test(v)) continue
    if (!exists(isAbsolute(v) ? v : join(base, v))) out.push(`${k}: ${v} not found`)
  }
  const g = field('Gate')
  if (!g || PLACEHOLDER.test(g) || /^(none|n\/a|-+|tbd|todo)\.?$/i.test(g)) out.push('no `Gate:` line with the verdict\'s link or path')
  const inp = field('Inputs').replace(/^`|`$/g, ''), none = /^none\b[,:;. \t-]*(.*)$/i.exec(inp)
  if (!inp || PLACEHOLDER.test(inp)) out.push('no `Inputs: <plan>` or `Inputs: none, <why>` line: the job names the assets it builds on (#910)')
  else if (none) { if (!why(none[1])) out.push('Inputs: none without a why') }
  else {
    const plan = isAbsolute(inp) ? inp : join(base, inp)
    const t = exists(plan) ? readOr(plan, (p) => readFileSync(p, 'utf8')) : null
    if (t === null) out.push(`Inputs: ${inp} not found`)
    else out.push(...inputsProblems(t, resolve(inputsRoot || dirname(plan))).map((p) => `stale or missing input ${p}`))
  }
  return out
}

// The job runner's refusal (scripts/laptop-job.mjs): every Blender job and any job flagged --expensive needs --plan and --lock,
// unless --cheap "<why>" (a check strip, a test frame) says why it is not an expensive stage.
export const expensiveJob = (cmd, opt) => !opt.cheap && (opt.expensive === true || /blender/i.test(cmd.join(' ')))
const readOr = (p, readText) => { try { return readText(p) } catch { return null } }
// #871: the plan also names its pre-gate file (`Pre-gate: <path>`, the proven recipe and the owner rows) and that file is green at stage plan.
// The file and OWNER-REGRESSIONS.md lie in the project files root (docs/laptop-folders.md rule 8: its "where is what" table names the laptop twin); --root or CLAUDE_SETUP_PROJECT_FILES is that folder.
export function jobGateProblem(cmd, opt, { readText = (p) => readFileSync(p, 'utf8'), exists = isFile, pregate = pregateCheck } = {}) {
  if (!expensiveJob(cmd, opt)) return null
  const how = 'an expensive job (a render, simulation or bake) needs --plan <plan with ## Prior art> and --lock <LOCK.md with Lock: PASS> (gate.md, Lock before an expensive step); a check strip or test frame passes --cheap "<why>"'
  const miss = ['plan', 'lock'].filter((k) => !opt[k])
  if (miss.length) return `${miss.map((k) => `--${k}`).join(' and ')} missing: ${how}`
  const plan = readOr(opt.plan, readText)
  if (plan === null) return `--plan ${opt.plan} not found`
  const p = planProblems(plan)
  if (p.length) return `--plan ${opt.plan} is red: ${p[0]}`
  const lock = readOr(opt.lock, readText)
  if (lock === null) return `--lock ${opt.lock} not found`
  const l = lockProblems(lock, { base: dirname(resolve(opt.lock)), exists })
  if (l.length) return `--lock ${opt.lock} is red: ${l[0]}`
  const pg = (/^[ \t>*_-]*Pre-gate:(?:\*\*|__)?[ \t]*`?([^`\n]*?)`?[ \t*_]*$/im.exec(plan)?.[1].trim() ?? '').replace(/^(?:plan|gate)\s+(?=\S)/i, '').replace(/^\/mnt\/(?:attach\/)?project-files\//, '')   // the hand-in form `plan <path>` and a cloud path both mean the path under the root
  if (!pg || PLACEHOLDER.test(pg)) return `--plan ${opt.plan} has no \`Pre-gate: <path>\` line: the pre-gate file (proven recipe and owner rows, PREGATE.md in the project files; the list OWNER-REGRESSIONS.md and PREGATE-DOCS.md lie in that same folder, its map file's "where is what" table gives the laptop path) is asked before the job, not after`
  const root = opt.root || process.env.CLAUDE_SETUP_PROJECT_FILES
  if (!root) return 'a Pre-gate: line needs the project files folder: pass --root <folder with PREGATE-DOCS.md> or set CLAUDE_SETUP_PROJECT_FILES'
  const roots = [resolve(root)]
  const file = isAbsolute(pg) ? pg : [join(roots[0], pg), join(dirname(resolve(opt.plan)), pg)].find((f) => exists(f)) ?? join(roots[0], pg)
  const g = pregate(file, 'plan', roots).problems
  return g.length ? `pre-gate file ${pg} is red: ${g[0]}` : null
}

export function main([kind, file], log = console.log) {
  if (!['plan', 'lock'].includes(kind) || !file) { log('usage: prior-art.mjs plan <PLAN.md> | lock <LOCK.md>'); return 2 }
  const text = readOr(file, (p) => readFileSync(p, 'utf8'))
  const problems = text === null ? [`${file} not found`] : kind === 'plan' ? planProblems(text) : lockProblems(text, { base: dirname(resolve(file)) })
  log(problems.length ? [`PRIOR-ART RED ${file}`, ...problems.map((x) => `  - ${x}`)].join('\n') : `PRIOR-ART OK ${file}`)
  return problems.length ? 1 : 0
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))

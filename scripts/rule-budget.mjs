// Rule budget (cleanup/PLAN.md step 2, yskills 2026-11-12): the prose rules of this setup only shrink. A "rule line" is a
// paragraph or list item with never / must / always / "no ... without". One that carries `[guard: ...]` naming an existing
// file (test, hook, script) is enforced and not counted. config/rule-budget.json freezes the unguarded count per file;
// a file may stay or fall, never grow, and a fall must be frozen so it cannot be refilled. Raise a count only on purpose: `node scripts/rule-budget.mjs --freeze`.
// A fall must be a real cut: the count of lines with any prohibition wording (WIDE) has to fall with it, so rewording never/must/always away fails.
// Used by scripts/check.mjs (so pre-pr and CI run it); the Monday audit reads the number this prints.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blocks } from './dup-rules.mjs'

const RULE = /\b(never|must|always)\b|\bno\b[^.]*\bwithout\b/i
// A prohibition in any wording (only, not, stay out ...): a rule reworded to dodge RULE still shows here. Lines are not
// counted as rules for this; it only proves a fall in the budget is a real cut (the wide count must fall with it).
const WIDE = /\b(never|must|always|only|not|no|don'?t|doesn'?t|cannot|can'?t|without|stay(s)? out|forbid\w*|banned?|instead of)\b/i
const GUARD = /\[guard:([^\]]*)\]/
// #913: a guarded rule keeps one line; the guard's message holds the detail. Paragraphs (blank-line separated, code fences
// left out) that carry a `[guard: ...]` tag and are over this size are counted per doc with their bytes; both only fall.
// Limit: a blank line that splits a paragraph, or detail moved to an untagged neighbour, lowers the count with no cut; a reviewer reads the diff.
const LONG = 600
export const guardedLong = (text) => text.replace(/```[\s\S]*?```/g, '').split(/\n\s*\n/).map((p) => p.trim())
  .filter((p) => GUARD.test(p) && Buffer.byteLength(p) > LONG).reduce((a, p) => ({ count: a.count + 1, bytes: a.bytes + Buffer.byteLength(p) }), { count: 0, bytes: 0 })

// Same reading as check.mjs (Rule enforcement): deny|ask name a rule in global/settings.json, test|hook a .mjs file; a bare path is a file.
// guardOk(kind, target): does that guard exist.
const parseGuard = (g) => {
  const m = g.trim().match(/^(deny|ask|test|hook)\s+(.+)$/)
  if (!m) return { kind: 'file', target: g.trim().split(/[\s,]/)[0] }
  return { kind: m[1], target: /^(deny|ask)$/.test(m[1]) ? m[2].trim() : m[2].split(/[\s,]/)[0] }
}

// files: [[path, text]]. Returns the unguarded rule lines per file and the guard tags that name nothing.
export function measure(files, guardOk) {
  const perFile = {}
  const wide = {}
  const badGuards = []
  const long = {}
  for (const [f, text] of files) {
    const g = guardedLong(text)
    if (g.count) long[f] = g
    for (const b of blocks(text)) {
      if (/^#/.test(b)) continue
      const g = b.match(GUARD)?.[1]
      const isRule = RULE.test(b)
      let guarded = false
      if (g !== undefined) {
        const { kind, target } = parseGuard(g)
        if (/^(deny|ask)$/.test(kind) || /\.mjs$/.test(target)) {
          guarded = guardOk(kind, target)
          if (!guarded && isRule) badGuards.push(`${f}: [guard: ${g.trim()}] names ${target}, which does not exist`)
        }
      }
      if (guarded) continue
      if (WIDE.test(b)) wide[f] = (wide[f] ?? 0) + 1
      if (!isRule) continue
      perFile[f] = (perFile[f] ?? 0) + 1
    }
  }
  return { total: Object.values(perFile).reduce((a, n) => a + n, 0), perFile, wide, badGuards, guardedLong: long }
}

export function compare(m, baseline) {
  const out = [...m.badGuards]
  for (const f of new Set([...Object.keys(m.perFile), ...Object.keys(baseline.perFile ?? {})])) {
    const n = m.perFile[f] ?? 0
    const was = baseline.perFile?.[f] ?? 0
    const wideFall = (baseline.wide?.[f]) === undefined ? Infinity : baseline.wide[f] - (m.wide?.[f] ?? 0)
    if (n < was && wideFall < was - n) out.push(`${f}: fell to ${n} from ${was} but the lines with any prohibition wording fell only ${wideFall} (need ${was - n}): rewording is not a cut; delete the line, move it to its one home, or guard it`)
    else if (n < was) out.push(`${f}: fell to ${n} from ${was}; lock the gain in, run \`node scripts/rule-budget.mjs --freeze\` (else a new rule fits in the gap)`)
    if (n > was) out.push(`${f}: ${n - was} new prose rule line(s) (${n}, budget ${was}); give each a \`[guard: test|hook <existing file>]\` and its test, or drop one elsewhere (docs/MAP.md, Checks)`)
  }
  if (baseline.guardedLong) {
    for (const f of new Set([...Object.keys(m.guardedLong ?? {}), ...Object.keys(baseline.guardedLong)])) {
      const n = m.guardedLong?.[f] ?? { count: 0, bytes: 0 }
      const was = baseline.guardedLong[f] ?? { count: 0, bytes: 0 }
      if (n.count > was.count || n.bytes > was.bytes) out.push(`${f}: ${n.count} guarded paragraphs over ${LONG} B (${n.bytes} B), budget ${was.count} (${was.bytes} B): a guarded rule keeps what, one sentence why and its tag; the guard's message holds the detail (#913)`)
      else if (n.count < was.count || n.bytes < was.bytes) out.push(`${f}: guarded paragraphs fell to ${n.count} (${n.bytes} B) from ${was.count} (${was.bytes} B); lock the gain in, run \`node scripts/rule-budget.mjs --freeze\``)
    }
  }
  return out
}

// S11b: CLAUDE.md is read at every boot; its byte cap lives in the frozen baseline (`claudeMdMaxBytes`).
export const capProblems = (claude, baseline) => {
  const bytes = Buffer.byteLength(claude)
  return baseline.claudeMdMaxBytes !== undefined && bytes > baseline.claudeMdMaxBytes ? [`CLAUDE.md is ${bytes} bytes, cap ${baseline.claudeMdMaxBytes} (config/rule-budget.json): move the rule to its home (docs/MAP.md)`] : []
}

const here = dirname(dirname(fileURLToPath(import.meta.url)))
const walk = (root, d) => readdirSync(join(root, d)).flatMap((n) => {
  const rel = `${d}/${n}`
  return statSync(join(root, rel)).isDirectory() ? walk(root, rel) : rel.endsWith('.md') ? [rel] : []
})
// The files whose prose counts: CLAUDE.md, docs (not research, archive, proposals), the operator skill (not templates).
export const budgetFiles = (root = here) => ['CLAUDE.md', ...walk(root, 'docs').filter((f) => !/^docs\/(research|archive|proposals)\//.test(f)), ...walk(root, '.claude/skills/operator').filter((f) => !f.includes('/templates/'))]
export const measureRepo = (root = here) => {
  const perm = JSON.parse(readFileSync(join(root, 'global/settings.json'), 'utf8')).permissions ?? {}
  const guardOk = (kind, target) => kind === 'deny' ? (perm.deny ?? []).includes(target) : kind === 'ask' ? (perm.ask ?? []).includes(target) : existsSync(join(root, target))
  return measure(budgetFiles(root).map((f) => [f, readFileSync(join(root, f), 'utf8')]), guardOk)
}
// #877: byte budget for the guards, the three big boot docs and the coordinator playbook (#907). A budget is the frozen size rounded up to 1 KB; a guard
// script without one fails, so a new guard has to say what it costs. Raise a budget only on purpose: --freeze.
export const BYTE_FILES = (root = here) => [...readdirSync(join(root, 'global')).filter((f) => f.endsWith('.mjs')).map((f) => `global/${f}`), 'docs/TEAMS.md', 'docs/MAP.md', '.claude/skills/operator/gate.md', '.claude/skills/operator/roles/project-manager.md']
export const byteSizes = (root = here) => Object.fromEntries(BYTE_FILES(root).map((f) => [f, statSync(join(root, f)).size]))
export const byteProblems = (sizes, baseline) => {
  if (!baseline.maxBytes) return []
  return Object.entries(sizes).flatMap(([f, n]) => baseline.maxBytes[f] === undefined ? [`${f} has no byte budget (config/rule-budget.json maxBytes): run \`node scripts/rule-budget.mjs --freeze\` on purpose`]
    : n > baseline.maxBytes[f] ? [`${f} is ${n} bytes, budget ${baseline.maxBytes[f]} (config/rule-budget.json): cut it back or move detail to its one home (docs/MAP.md); raise the budget only on purpose with --freeze`] : [])
}
// --freeze: a new budget is the size rounded up to 1 KB; an existing lower cap the file fits in stays (#913: gate.md 40,679).
export const freezeBytes = (sizes, was = {}) => Object.fromEntries(Object.entries(sizes).map(([f, n]) => [f, was[f] !== undefined && n <= was[f] ? Math.min(was[f], Math.ceil(n / 1024) * 1024) : Math.ceil(n / 1024) * 1024]))
export const BASELINE = join(here, 'config/rule-budget.json')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const m = measureRepo()
  if (process.argv.includes('--freeze')) {
    const was = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {}
    writeFileSync(BASELINE, `${JSON.stringify({ ...(was.claudeMdMaxBytes === undefined ? {} : { claudeMdMaxBytes: was.claudeMdMaxBytes }), perFile: m.perFile, wide: m.wide, guardedLong: m.guardedLong, maxBytes: freezeBytes(byteSizes(), was.maxBytes), ...(was.topics === undefined ? {} : { topics: was.topics }), ...(was.topicAllow === undefined ? {} : { topicAllow: was.topicAllow }) }, null, 2)}\n`)
    console.log(`rule budget frozen: ${m.total} unguarded rule lines in ${Object.keys(m.perFile).length} files`)
  } else {
    const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : { perFile: {} }
    const problems = [...compare(m, baseline), ...capProblems(readFileSync(join(here, 'CLAUDE.md'), 'utf8'), baseline), ...byteProblems(byteSizes(), baseline)]
    console.log(`rule budget: ${m.total} unguarded rule lines (baseline ${Object.values(baseline.perFile).reduce((a, n) => a + n, 0)}) in ${Object.keys(m.perFile).length} files`)
    const gl = Object.entries(m.guardedLong)
    console.log(`guarded paragraphs over ${LONG} B: ${gl.reduce((a, [, g]) => a + g.count, 0)} (${gl.reduce((a, [, g]) => a + g.bytes, 0)} B); ${gl.map(([f, g]) => `${f} ${g.count}/${g.bytes}`).join(', ')}`)
    if (problems.length) { console.error(problems.map((p) => `x ${p}`).join('\n')); process.exit(1) }
  }
}

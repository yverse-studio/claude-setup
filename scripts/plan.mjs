#!/usr/bin/env node
// The project's one living plan, PLAN.json (offline plan, roles/project-manager.md, Masterplan). Threads change it only
// through this script, so the JSON never breaks and the rules hold: done needs evidence, wartet names what it
// waits on, drop says why, ids are unique. The coordinator only reads the file.
// Usage: node scripts/plan.mjs init goal=<text> | goal <text> | check | stand | set <id> key=value... | add key=value... [--file <path>]
// Default file: $PLAN_FILE, else /mnt/project-files/PLAN.json.
import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STATUSES = ['todo', 'doing', 'wartet', 'done', 'drop']
const today = () => `${new Date().toISOString().slice(0, 16)}Z` // `updated` holds the minute (2026-11-15T05:50Z), so the age shows (#605); an old date-only value still reads as midnight UTC

// #703: a project that locks owner picks (an approval/INDEX.md, scripts/approve.mjs) builds a doing item against its locked picture.
// Bounded look, no deep walk: beside the plan file, or in a thing folder two levels under its lib/ (lib/characters/CH_x/approval/).
export function hasApproval(dir) {
  const has = (d) => existsSync(join(d, 'approval', 'INDEX.md'))
  const sub = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(d, e.name)) : [])
  return has(dir) || sub(join(dir, 'lib')).some((kind) => sub(kind).some(has))
}

export function problems(plan, { approval = false } = {}) {
  const out = []
  if (!plan?.goal) out.push('plan: goal is missing')
  if (!Array.isArray(plan?.items)) return [...out, 'plan: items is not a list']
  const seen = new Set()
  for (const it of plan.items) {
    const id = it.id ?? '?'
    if (!/^M[1-9]\d*$/.test(id)) out.push(`${id}: id is not M<n>`)
    if (seen.has(id)) out.push(`${id}: id used twice`)
    seen.add(id)
    if (!it.title) out.push(`${id}: title is missing`)
    if (!STATUSES.includes(it.status)) out.push(`${id}: status "${it.status}" is not one of ${STATUSES.join(', ')}`)
    if (it.status === 'done' && !it.evidence) out.push(`${id}: done needs evidence (PR, live URL or screenshot link)`)
    // #909: a wait names what, who owns it and what runs meanwhile; the view and the daily reader show its age (waits_since)
    if (it.status === 'wartet') for (const [k, hint] of [['waits_on', 'a card, his hands, another item'], ['waits_owner', 'yskills, a thread or external'], ['fallback', 'what runs meanwhile, or "none, <why>"']]) if (!it[k]) out.push(`${id}: wartet needs ${k} (${hint})`)
    if (/^none\W*$/i.test(it.fallback ?? '')) out.push(`${id}: fallback "none" needs a why`)
    if (it.status === 'drop' && !it.why) out.push(`${id}: drop needs why`)
    const target = String(it.target_image ?? '').trim()
    if (approval && it.status === 'doing' && (!target || (/^n\/a\b/i.test(target) && target.replace(/^n\/a\W*/i, '').length < 10))) out.push(`${id}: doing needs target_image, the locked picture or "n/a <why, 10+ characters>" (approve.mjs lock --item ${id} --plan <this file>, or plan.mjs set ${id} target_image=<path | n/a why>)`)
  }
  return [...out, ...depProblems(plan.items)]
}

// `deps` = comma list of item ids that must be done first (offline plan; roles/project-manager.md, Masterplan). Checked on open items only:
// ids exist, no self-dep, no dep on a dropped item (it never clears), no cycle. Once a plan uses `deps` anywhere, every M<n>
// (and M<a>-M<b> range) named in an open item's waits_on or next must also be in its deps, so the graph is never hollow.
const OPEN = (it) => !['done', 'drop'].includes(it.status)
const idList = (s) => String(s ?? '').split(/[,\s]+/).filter(Boolean)
const idNum = (id) => Number(String(id).slice(1))
export function namedIds(text, ids) {
  const out = new Set()
  for (const m of String(text ?? '').matchAll(/\bM(\d+)\s*[-–]\s*M(\d+)\b/g)) for (const id of ids) if (idNum(id) >= +m[1] && idNum(id) <= +m[2]) out.add(id)
  for (const m of String(text ?? '').matchAll(/\bM(\d+)\b/g)) out.add(`M${m[1]}`)
  return [...out]
}
function depProblems(items) {
  const out = []
  const byId = new Map(items.map((it) => [it.id, it]))
  const open = items.filter(OPEN)
  const adopted = items.some((it) => 'deps' in it)
  for (const it of open) {
    const deps = idList(it.deps)
    for (const d of deps) {
      if (d === it.id) out.push(`${it.id}: depends on itself`)
      else if (!byId.has(d)) out.push(`${it.id}: dep ${d} does not exist`)
      else if (byId.get(d).status === 'drop') out.push(`${it.id}: dep ${d} is dropped and never clears`)
    }
    if (!adopted) continue
    for (const d of namedIds(`${it.waits_on ?? ''} ${it.next ?? ''}`, [...byId.keys()])) {
      if (d !== it.id && byId.has(d) && OPEN(byId.get(d)) && !deps.includes(d)) out.push(`${it.id}: names ${d} in waits_on/next but not in deps`)
    }
  }
  const state = new Map()
  const visit = (id, path) => {
    if (state.get(id) === 1) { out.push(`cycle: ${[...path.slice(path.indexOf(id)), id].join(' -> ')}`); return }
    if (state.get(id) === 2) return
    state.set(id, 1)
    for (const d of idList(byId.get(id)?.deps)) if (byId.has(d) && d !== id && OPEN(byId.get(d))) visit(d, [...path, id])
    state.set(id, 2)
  }
  for (const it of open) visit(it.id, [])
  return out
}

// A write is refused only for a problem it adds: an old plan's problem stays a `check` line and blocks no other item (#909 gate 1).
const valid = (plan, was) => { const had = new Set(was ? problems(was) : []); const p = problems(plan).filter((x) => !had.has(x)); if (p.length) throw new Error(p.join('\n')); return plan }
const stamp = (it, date, was) => (it.status === 'wartet' && (!it.waits_since || (was && was !== 'wartet')) ? { ...it, waits_since: date } : it) // a wait's start: set when it turns wartet or has none

export function setItem(plan, id, fields, date = today()) {
  if (!plan.items.some((it) => it.id === id)) throw new Error(`no item ${id}`)
  return valid({ ...plan, updated: date, items: plan.items.map((it) => (it.id === id ? stamp({ ...it, ...fields }, date, it.status) : it)) }, plan)
}

export function addItem(plan, fields, date = today()) {
  const next = Math.max(0, ...plan.items.map((it) => Number(String(it.id).slice(1)) || 0)) + 1
  return valid({ ...plan, updated: date, items: [...plan.items, stamp({ id: `M${next}`, status: 'todo', ...fields }, date)] }, plan)
}

// Ready: todo with every dep done, by id. global/card-render.mjs `ready` is the same rule for ISSUES.md (it cannot import this script: scripts/plan.test.mjs pins that both agree).
export const ready = (items) => {
  const open = new Set(items.filter(OPEN).map((it) => it.id))
  return items.filter((it) => it.status === 'todo' && idList(it.deps).every((d) => !open.has(d))).sort((a, b) => idNum(a.id) - idNum(b.id))
}

export function stand(plan, now = Date.now()) {
  const age = now - Date.parse(plan.updated), hours = Math.floor(age / 3_600_000) // NaN for a missing or odd value: no stale line
  const by = (s) => plan.items.filter((it) => it.status === s)
  const open = plan.items.filter((it) => it.status !== 'drop')
  const line = (it, extra = '') => `${it.id} ${it.title}${it.owner ? ` (${it.owner})` : ''}${extra}`
  const list = (items, fmt) => items.map(fmt).join('; ') || '-'
  return [
    `Ziel: ${plan.goal} (Stand ${plan.updated ?? '?'})`,
    ...(age > 7_200_000 ? [`stale: last change ${hours} h ago (the thread that finishes an item sets it: plan.mjs set <id> status=done evidence=<link>)`] : []),
    `${by('done').length}/${open.length} done`,
    `Läuft: ${list(by('doing'), (it) => line(it))}`,
    `Wartet: ${list(by('wartet'), (it) => line(it, `: ${it.waits_on}, owner ${it.waits_owner ?? '?'}, fallback ${it.fallback ?? '?'}${it.waits_since ? `, ${Math.floor((now - Date.parse(it.waits_since)) / 36e5)} h` : ''}`))}`,
    `Als Nächstes: ${list(ready(plan.items).slice(0, 3), (it) => line(it))}`,
  ].join('\n')
}

const fieldsOf = (args) => Object.fromEntries(args.map((a) => { const i = a.indexOf('='); if (i < 1) throw new Error(`not key=value: ${a}`); return [a.slice(0, i), a.slice(i + 1)] }))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const fi = args.indexOf('--file')
  const file = fi >= 0 ? args.splice(fi, 2)[1] : process.env.PLAN_FILE || '/mnt/project-files/PLAN.json'
  const [cmd, ...rest] = args
  try {
    if (!file) throw new Error('--file needs a path')
    const write = (p) => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`); renameSync(tmp, file); console.log(stand(p)) }
    if (cmd === 'init') {
      if (existsSync(file)) throw new Error(`${file} exists; change it with set, add or goal`)
      write(valid({ goal: fieldsOf(rest).goal, updated: today(), items: [], decisions: [] }))
      process.exit(0)
    }
    if (!existsSync(file)) throw new Error(`${file} is missing; start it with: plan.mjs init goal="<the goal>"`)
    const plan = JSON.parse(readFileSync(file, 'utf8')) // read right before the write: other threads write too
    if (cmd === 'set' && !rest[0]) throw new Error('set needs an item id, e.g. set M3 status=doing')
    if (cmd === 'goal') write(valid({ ...plan, goal: rest.join(' '), updated: today() }, plan))
    else if (cmd === 'check') { const p = problems(plan, { approval: hasApproval(dirname(resolve(file))) }); if (p.length) throw new Error(p.join('\n')); console.log(`${file}: ok, ${plan.items.length} items`) }
    else if (cmd === 'stand') console.log(stand(plan))
    else if (cmd === 'set') write(setItem(plan, rest[0], fieldsOf(rest.slice(1))))
    else if (cmd === 'add') write(addItem(plan, fieldsOf(rest)))
    else throw new Error('usage: plan.mjs init goal=<text> | goal <text> | check | stand | set <id> key=value... | add key=value... [--file <path>]')
  } catch (e) { console.error(`plan: ${e.message}`); process.exit(1) }
}

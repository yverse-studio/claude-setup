#!/usr/bin/env node
// Pipeline gates from the companyxy error report 2026-11-12 (docs/character-workflow.md, Gates; gate.md, Asset PRs).
// Pure checks over plain data, so they run in CI and on the laptop without Blender:
//   sheet <SHEET.md...>        point 3  cast sheet with measures and a look lock before any model
//   fit <measure.json>         point 4  every fit measured against all BT_ presets and all CH_ keys
//   look <look_states.json>    point 5  every look state sets every look switch
//   drivers <drivers.json>     point 5  no driver with a dead or unresolved variable (dump: scripts/blender/dump_drivers.py)
//   previews <dir> [--fix]     point 7  thumb.jpg older than a final render in its folder
//   intake <asset dir> --inventory <measure.json>   asset-intake: a downloaded asset is processed, not listed (licence, source, a row and preview per base of the body's _inventory)
//   pregate <PREGATE.md> --stage plan|gate --root <project files folder> [--root <dir>]   #689  a builder's file that quotes the recipe and the old errors it read
//   rows <OWNER-REGRESSIONS.md> [--run --root <dir>]   #866  the owner regression list: its shape, and with --run every cmd: row executed from --root (120 s each)
//   retired <decisions file> <doc or folder>... [--rules <claude-setup root>]   #713  wording a decision ended (Retired: "...") still in a plan, gate or handoff doc, or standing as a claude-setup rule
//   inputs <PLAN.md> --root <dir>   #910  each `## Inputs` row's STATUS.md `Base: <id> <path> <sha12>` names the plan's base and its hash now
//   cards <scene folder>       #630    one scene card path: a root copy or a v3/v4 conflict copy beside it is RED, every path named
// Each prints OK or RED lines and exits 1 on any RED.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pregateCheck, ownerRows } from '../global/rule-guard.mjs'
import { budgetFiles } from './rule-budget.mjs'
import { manifest, sha256 } from './build-id.mjs'

// A bold label (`**Adult use:** no`) closes its `**` after the colon: skip it, or the value reads "** no" (gate #483 r2, F1).
const field = (text, label) => text.match(new RegExp(`^[ \\t>*-]*\\**${label}\\**:\\**[ \\t]*(.*)$`, 'im'))?.[1]?.trim() ?? null
const placeholder = (v) => !v || /<[^>\n]+>/.test(v.replace(/<https?:[^>]*>/g, ''))

// Point 3: stage 1 and 2 of docs/preproduction-workflow.md. No body, face or outfit job starts on a sheet this rejects.
// `dir` (the sheet's character folder, #599) is given by the CLI: a sheet with a look lock needs a DECISIONS.md beside it, the one file of the owner's choices.
export function sheetProblems(text, dir) {
  const out = []
  const need = (label, ok, hint) => { const v = field(text, label); if (placeholder(v) || !ok(v)) out.push(`${label}: ${hint}`) }
  need('Age', (v) => Number(v.match(/\d+/)?.[0]) >= 18, 'a number, 18 or more')
  need('Height', (v) => /\d{2,3}\s*cm/.test(v), 'height in cm, e.g. 168 cm')
  need('Measurements', (v) => (v.match(/\d+(\.\d+)?/g) ?? []).length >= 3, 'bust / waist / hips as three numbers')
  need('Base body and preset', (v) => v.length > 3, 'the base body and its preset values')
  need('Silhouette numbers', (v) => /\d/.test(v), 'the numbers the gate silhouette row checks')
  need('Hair', (v) => v.length > 3, 'colour by comparison, length, texture')
  need('Palette', (v) => v.split(/[,/]/).filter((x) => x.trim()).length >= 3, '3 to 5 colours')
  need('Look-Lock', (v) => /\d{4}-\d{2}-\d{2}/.test(v) && /(https?:\/\/|#cmsg_?[A-Za-z0-9]{6,})/i.test(v), 'owner card link and date (YYYY-MM-DD) of the approval')
  if (dir && !out.some((p) => p.startsWith('Look-Lock')) && !existsSync(join(dir, 'DECISIONS.md'))) out.push(`DECISIONS.md: none in ${resolve(dir)}; one file beside the sheet holds every owner decision of this character (docs/character-workflow.md, Owner decisions)`)
  return out
}

// Point 4: the measure output of tools/laptop/fit_garment.py carries `_inventory` ({BT: [...], CH: [...]}, the body's keys).
// Every piece's `after` block (`before` for a measure-only run) needs a state per BT_ preset and a `char_<name>` per CH_ key, all inside the limit.
const OFFSET_MM = 4
const FACE_MAX_PCT = 0.5
export function fitReportProblems(report) {
  const inv = report?._inventory
  if (!inv?.BT || !inv?.CH) return ['report has no _inventory {BT, CH}: measure with the current fit_garment.py, which lists the body keys']
  const need = [...inv.BT, ...inv.CH.map((k) => `char_${k.replace(/^CH_/, '')}`)]
  const out = []
  for (const [item, pieces] of Object.entries(report)) {
    if (item.startsWith('_')) continue
    for (const [piece, r] of Object.entries(pieces)) {
      if (piece.startsWith('_')) continue
      const block = r.after ?? r.before ?? {}
      const missing = need.filter((k) => !block[k])
      if (missing.length) out.push(`${item}/${piece}: not measured against ${missing.join(', ')}`)
      for (const k of need) {
        const s = block[k]
        if (s && (s.depth_mm > OFFSET_MM || s.face_deep_pct > FACE_MAX_PCT)) out.push(`${item}/${piece}: ${k} clips ${s.depth_mm} mm deep, ${s.face_deep_pct} % of faces (limit ${OFFSET_MM} mm, ${FACE_MAX_PCT} %)`)
      }
    }
  }
  return out
}

// Point 5: a sheet script sets every look switch (tights_on, shoes_on, ...) for every state it renders, never only the ones it remembers.
export function lookStateProblems({ switches = [], states = {} } = {}) {
  if (!switches.length) return ['no look switches listed: dump the body\'s custom properties that change the look into "switches"']
  const out = []
  for (const [name, set] of Object.entries(states)) {
    const miss = switches.filter((s) => !(s in set))
    if (miss.length) out.push(`state "${name}" does not set ${miss.join(', ')}`)
  }
  return out
}

// Point 5: drivers as dumped by scripts/blender/dump_drivers.py. A scripted driver's variable must appear in its expression
// (Rika's foot-in-shoe driver had a dead variable) and every target must resolve.
export function driverProblems(drivers) {
  const out = []
  for (const d of drivers) {
    const where = `${d.owner} ${d.path}`
    for (const v of d.variables ?? []) {
      if (d.type === 'SCRIPTED' && !new RegExp(`\\b${v.name}\\b`).test(d.expression ?? '')) out.push(`${where}: variable ${v.name} is not used in "${d.expression}"`)
      for (const t of v.targets ?? []) {
        const single = !v.type || v.type === 'SINGLE_PROP'   // transform and distance variables point at an id and a bone, not a data path
        if (v.type !== 'CONTEXT_PROP' && (!t.id || (single && !t.data_path))) out.push(`${where}: variable ${v.name} has no target`)
        else if (v.type !== 'CONTEXT_PROP' && !t.resolved) out.push(`${where}: variable ${v.name} (${t.data_path || t.bone_target || v.type}) does not resolve`)
      }
    }
  }
  return out
}

// Point 7: thumb.jpg must be newer than every final render beside it.
const FINAL = /\.(webm|mp4|mov|gif)$/i
export function stalePreviews(root) {
  const out = []
  const walk = (dir) => {
    const names = readdirSync(dir, { withFileTypes: true })
    const thumb = names.find((e) => e.isFile() && e.name === 'thumb.jpg')
    const finals = names.filter((e) => e.isFile() && FINAL.test(e.name) && !/^(thumb|preview)/i.test(e.name)).map((e) => ({ name: e.name, mtime: statSync(join(dir, e.name)).mtimeMs }))
    if (thumb && finals.length) {
      const t = statSync(join(dir, 'thumb.jpg')).mtimeMs
      const newer = finals.filter((f) => f.mtime > t)
      if (newer.length) out.push({ dir, finals: newer.map((f) => f.name), final: join(dir, newer.sort((a, b) => b.mtime - a.mtime)[0].name) })
    }
    for (const e of names) if (e.isDirectory() && !/^(_|\.|node_modules)/.test(e.name)) walk(join(dir, e.name))
  }
  walk(root)
  return out
}

// asset-intake (.claude/skills/asset-intake): `lib/<typ>/<kategorie>/<PREFIX>_<name>/` holds source/, LICENCE.md, intake.json and the previews.
// intake.json: {type, rows: {<key>: {preview, number | visual + why}}, catalog: {bases_fitted, md5}}. The list of bases is NOT in it: the caller passes the
// body's `_inventory` (BT_ presets and char_<name> per CH_ key, as fit_garment.py writes it into measure.json), so an author cannot shorten it.
// A report that is only a file list has no rows and fails.
const LICENCE_FIELDS = ['Source', 'Licence', 'Commercial use', 'Adult use', 'Attribution']
const USE_OK = /^(yes|ja)[\s.!]*$/i // Adult use and Commercial use are allow-lists: only a bare yes or ja passes (a restriction after it, "yes?", "?", "not specified", anything else is quarantine; gate #483 r3, N1)
const allFields = (text, label) => [...text.matchAll(new RegExp(`^[ \\t>*-]*\\**${label}\\**:\\**[ \\t]*(.*)$`, 'gim'))].map((m) => m[1].trim()) // a repeated line must pass too, the first one does not win (N4)
const TYPES = ['garment', 'hair', 'eyes', 'face', 'prop'] // steps.md; eyes, faces and props may say "visual" with a reason where no metric exists
const NUMBER_TYPES = ['garment', 'hair']
const isImage = (p) => /\.(png|jpe?g|webp)$/i.test(p) && existsSync(p) && statSync(p).isFile() && statSync(p).size > 0 // a folder or an empty file is no preview (gate #483 r4)
export const bodyInventory = (report) => report?._inventory?.BT && report?._inventory?.CH ? [...report._inventory.BT, ...report._inventory.CH.map((k) => `char_${String(k).replace(/^CH_/, '')}`)] : []
export function intakeProblems(dir, inventory = []) {
  const out = []
  const at = (...p) => join(dir, ...p)
  const isDir = (...p) => existsSync(at(...p)) && statSync(at(...p)).isDirectory() // a file where a folder belongs is a RED line, not a stack trace (gate #483 r5, S2)
  const files = isDir('source') ? readdirSync(at('source')) : []
  if (!files.length) out.push('source/ is missing or empty: keep the untouched download once')
  const licence = ['LICENCE.md', 'LICENSE.md', 'licence.txt'].map((n) => at(n)).find(existsSync)
  if (!licence) out.push('no LICENCE.md: a download with no licence note goes to inbox/_quarantine/, not the library')
  else {
    const text = readFileSync(licence, 'utf8')
    for (const f of LICENCE_FIELDS) if (placeholder(field(text, f))) out.push(`LICENCE.md has no real "${f}:" line`)
    for (const f of ['Commercial use', 'Adult use']) for (const v of allFields(text, f)) if (!USE_OK.test(v)) out.push(`LICENCE.md says "${f}: ${v}": only a bare yes or ja passes, the asset goes to inbox/_quarantine/, never into lib/`)
  }
  if (!inventory.length) out.push('no body inventory: pass --inventory <measure.json> (the fit_garment.py output with _inventory {BT, CH}); the list of bases is never typed into intake.json')
  if (!existsSync(at('intake.json'))) return [...out, 'no intake.json: the report is a file list, not a processed asset (rows, catalog)']
  let r
  try { r = JSON.parse(readFileSync(at('intake.json'), 'utf8')) } catch { return [...out, 'intake.json is not valid JSON'] }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return [...out, 'intake.json is not an object (type, rows, catalog)']
  const rows = r.rows && typeof r.rows === 'object' ? r.rows : {}
  if (!TYPES.includes(r.type)) out.push(`intake.json type "${r.type}" is none of ${TYPES.join(', ')} (steps.md)`)
  if (!Object.keys(rows).length) out.push('intake.json has no rows: a file list is not an intake, test and fit every base')
  const made = isDir('files') ? readdirSync(at('files')).map((n) => statSync(at('files', n)).mtimeMs) : []
  const needNumber = NUMBER_TYPES.includes(r.type)
  for (const k of inventory) {
    const row = rows[k]
    if (!row) { out.push(`base ${k}: no row (fit and number or visual check)`); continue }
    // one render per key, inside the asset's own preview/ folder: this one rule also rules out a shared image and a path outside the dir (gate #483 r5, B1)
    const own = new RegExp(`^preview/${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(png|jpe?g|webp)$`)
    const shot = typeof row.preview === 'string' && at(row.preview)
    if (typeof row.preview === 'string' && !own.test(row.preview)) out.push(`base ${k}: preview ${row.preview} must be preview/${k}.png (or .jpg, .jpeg, .webp): one render per base, inside the asset folder`)
    else if (!shot || !isImage(shot)) out.push(`base ${k}: preview ${row.preview ?? '(none)'} is not an image file (png, jpg, jpeg or webp, not empty)`)
    else if (made.some((m) => m > statSync(shot).mtimeMs)) out.push(`base ${k}: preview is older than the asset files, render it again`)
    const n = row.number
    const clear = n && typeof n === 'object' && Number.isFinite(n.min_mm) && Number.isFinite(n.inside_pct)
    const visualOk = row.visual === true && typeof row.why === 'string' && row.why.trim().length >= 10
    const hasNumber = n !== undefined && n !== null
    if (needNumber && !(clear && n.min_mm >= 0 && n.inside_pct === 0)) out.push(`base ${k}: a ${r.type} needs number {min_mm >= 0, inside_pct 0} (clearance.py), got ${JSON.stringify(n) ?? 'none'}`)
    else if (!needNumber && hasNumber && !(clear && n.min_mm >= 0 && n.inside_pct === 0)) out.push(`base ${k}: a ${r.type} number must be complete, min_mm >= 0 and inside_pct 0, got ${JSON.stringify(n)}; visual: true does not excuse a bad number`)
    else if (!needNumber && TYPES.includes(r.type) && !hasNumber && !visualOk) out.push(`base ${k}: needs number {min_mm, inside_pct}, or visual: true with a why of 10+ characters`)
  }
  const fitted = Array.isArray(r.catalog?.bases_fitted) && r.catalog.bases_fitted.every((k) => typeof k === 'string') ? r.catalog.bases_fitted : null
  if (!fitted) out.push('catalog.bases_fitted must be an array of base names')
  else if (inventory.some((k) => !fitted.includes(k))) out.push(`catalog.bases_fitted lacks ${inventory.filter((k) => !fitted.includes(k)).join(', ')}`)
  const md5 = r.catalog?.md5
  if (!md5 || typeof md5 !== 'object' || Array.isArray(md5) || !Object.keys(md5).length) out.push('catalog.md5 is empty: one hash per fitted file')
  else if (Object.values(md5).some((h) => !/^[0-9a-f]{32}$/i.test(String(h)))) out.push('catalog.md5 holds a value that is no md5 hash (32 hex characters)')
  return out
}

// A scene card is a file named scene_card, scene-card or scene card (any suffix, so v3 and conflict copies count) anywhere under the scene folder.
export function sceneCardProblems(root) {
  const found = []
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) { if (e.name !== '.git') walk(join(dir, e.name)) } else if (/^scene[-_ ]?card/i.test(e.name)) found.push(relative(root, join(dir, e.name)).replace(/\\/g, '/')) } }
  walk(root)
  return found.length > 1 ? [`${found.length} scene cards in one scene, keep one path and merge the rest into it: ${found.sort().join(', ')}`] : []
}

const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' })
export function refreshPreview(finalFile, exec = run) {
  const thumb = join(dirname(finalFile), 'thumb.jpg')
  const r = exec('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.5', '-i', finalFile, '-frames:v', '1', '-q:v', '3', thumb])
  return r.status === 0 ? { ok: true, thumb } : { ok: false, why: `ffmpeg exit ${r.status}` }
}

// #866 the cmd: rows of a list, run from root; a non-zero exit or a timeout is a problem that names the id. The CLI runs commands, the hook never does.
const runShell = (command, cwd) => spawnSync(command, { shell: true, cwd, timeout: 120000, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
export function runOwnerRows(active, root, exec = runShell) {
  const out = []
  for (const r of active) {
    if (r.kind !== 'cmd') continue
    const command = r.check.replace(/^cmd:\s*/i, '').replace(/^`+|`+$/g, '').trim()
    const x = exec(command, root)
    if (x.status !== 0) out.push(`${r.id}: command failed (exit ${x.status ?? (x.error?.code ?? 'timeout')}): ${command.slice(0, 80)}`)
  }
  return out
}

// #713: a decision line ends with `Retired: "<old wording>"; "<more>"`. Both sides compare without case, with * _ and backticks removed and whitespace
// collapsed across line breaks; `norm` keeps the source line of every kept character so a hit prints file:line.
const MIN_RETIRED = 20
const squash = (t) => t.toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
function norm(text) {
  let s = '', lines = [], line = 1, space = true
  for (const ch of text.toLowerCase()) {
    if (ch === '\n') line++
    if (/[*_`]/.test(ch)) continue
    if (/\s/.test(ch)) { if (!space) { s += ' '; lines.push(line) } space = true } else { s += ch; lines.push(line); space = false }
  }
  return { s, lines }
}
export function retiredPhrases(text) {
  const out = [], problems = []
  const all = text.split(/\r?\n/)
  all.forEach((l, i) => {
    const m = l.match(/Retired:\s*(.*)$/)
    if (!m) return
    const date = l.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? 'undated'
    const quoted = [...m[1].matchAll(/"([^"]*)"/g)].map((q) => q[1])
    const open = (m[1].match(/"/g) ?? []).length % 2 || /[;,]$/.test(m[1].trim()) || /^\s*"/.test(all[i + 1] ?? '')
    if (open) { problems.push(`decision ${date}: unclosed quote, or the Retired: list runs past its line; keep the Retired: phrases on one line`); return }
    if (!quoted.length) problems.push(`decision ${date}: "Retired:" names no "quoted phrase"`)
    for (const q of quoted) {
      if (squash(q).length < MIN_RETIRED) problems.push(`decision ${date}: retired phrase "${q}" is shorter than ${MIN_RETIRED} characters; name the whole wording that ends`)
      else out.push({ phrase: q, key: squash(q), date })
    }
  })
  return { phrases: out, problems }
}
const docFiles = (path, skip) => {
  const p = resolve(path)
  if (!existsSync(p)) return []
  if (statSync(p).isFile()) return !skip.has(p) && /\.(md|json)$/i.test(p) ? [p] : []
  return readdirSync(p, { withFileTypes: true }).flatMap((e) => {
    if (/^[_.]/.test(e.name) || (e.isDirectory() && e.name === 'archive')) return []
    return docFiles(join(p, e.name), skip)
  })
}
const hitAt = (file, key) => { const { s, lines } = norm(readFileSync(file, 'utf8')); const i = s.indexOf(key); return i < 0 ? 0 : lines[i] }
const skills = (root) => { const w = (d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(join(d, e.name)) : e.name.endsWith('.md') ? [join(d, e.name)] : []) : []; return w(join(root, '.claude', 'skills')) }
export function retiredCheck(decisionsFile, paths, rulesRoot) {
  if (!decisionsFile) return { problems: ['no decisions file given: retired <decisions file> <doc or folder>...'] }
  const dec = resolve(decisionsFile)
  if (!existsSync(dec)) return { problems: [`${dec}: no such file`] }
  if (!statSync(dec).isFile()) return { problems: [`${dec}: the decisions file is a folder, name the file`] }
  const { phrases, problems } = retiredPhrases(readFileSync(dec, 'utf8'))
  const skip = new Set([dec])
  if (!paths.length) problems.push('no doc or folder given: name the plan, gate and handoff docs to search')
  for (const x of paths) {
    const p = resolve(x)
    if (!existsSync(p)) problems.push(`${p}: no such file or folder`)
    else if (statSync(p).isFile() && !/\.(md|json)$/i.test(p)) problems.push(`${p}: not a .md or .json file`)
  }
  const files = [...new Set(paths.flatMap((p) => docFiles(p, skip)))]
  if (phrases.length && !files.length && paths.length) problems.push('no doc file searched: the given paths hold no .md or .json file to check')
  for (const f of files) for (const ph of phrases) { const n = hitAt(f, ph.key); if (n) problems.push(`${f}:${n} still carries retired "${ph.phrase}" (decision ${ph.date})`) }
  const root = resolve(rulesRoot)
  let rules = []
  try { rules = [...budgetFiles(root).map((f) => join(root, f)), ...skills(root)] } catch { /* a root without docs/ has no rules */ }
  rules = [...new Set(rules)].filter((f) => f !== dec && existsSync(f))
  if (!rules.length) problems.push(`no standing rule files under ${root} (--rules <claude-setup root>): the boundary cannot be checked`)
  else for (const ph of phrases) for (const f of rules) { const n = hitAt(f, ph.key); if (n) { problems.push(`"${ph.phrase}" is a standing rule (${relative(root, f).replace(/\\/g, '/')}:${n}); it changes only by a PR to claude-setup`); break } }
  return { problems, ok: `retired: ${phrases.length} phrase(s), ${files.length} file(s); rules ${root}, ${rules.length} file(s)` }
}

// #910 yskills point 8: an asset's STATUS.md names its base (`Base: <id> <path> <sha12>`, path from the root); a plan for asset work has
// `## Inputs` (`| Input | Base it must sit on |`). Red per input: not found, no Base: line, another base, a base file gone or changed since.
export function inputRows(text) {
  const m = /^##[ \t]+\**Inputs\**:?[ \t]*$/im.exec(text)
  if (!m) return null
  return text.slice(m.index + m[0].length).split(/^#{1,2}[ \t]/m)[0].split('\n').filter((l) => /^\s*\|/.test(l))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, ''))).filter((c) => c[0] && !/^:?-+:?$/.test(c[0]) && !/^input$/i.test(c[0]))
}
export function inputsProblems(text, root) {
  const rows = inputRows(text)
  if (!rows) return ['no `## Inputs` table (`| Input | Base it must sit on |`): a plan for asset work names what it builds on']
  if (!rows.length) return ['## Inputs has no rows: one per asset the work builds on']
  const at = (p) => (isAbsolute(p) ? p : join(root, p))
  return rows.flatMap(([input, want = '']) => {
    const dir = existsSync(at(input)) && statSync(at(input)).isFile() ? dirname(at(input)) : at(input)
    if (!existsSync(join(dir, 'STATUS.md'))) return [`${input}: not found (no STATUS.md at ${dir})`]
    const b = /^[ \t>*_-]*Base:[ \t*_]*(\S+)[ \t]+(.+?)[ \t]+([0-9a-f]{12})\b/im.exec(readFileSync(join(dir, 'STATUS.md'), 'utf8'))
    if (!b) return [`${input}: STATUS.md has no \`Base: <id> <path> <sha12>\` line`]
    const [id, path, said] = [b[1], b[2].replace(/^`|`$/g, ''), b[3].toLowerCase()], need = want.split(/\s+/)[0].replace(/^[`*_]+|[`*_]+$/g, '')
    if (!need || placeholder(want)) return [`${input}: the plan names no base`]
    if (id !== need) return [`${input}: sits on ${id}, the plan needs ${need}`]
    if (!existsSync(at(path))) return [`${input}: base ${id} ${path} not found`]
    const now = statSync(at(path)).isDirectory() ? manifest(at(path)).id : sha256(at(path)).slice(0, 12)
    return now === said ? [] : [`${input}: base ${id} ${path} is now ${now}, STATUS.md says ${said} (stale: refit or rebuild on the new base first)`]
  })
}

function main([cmd, ...args]) {
  const at = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))
  const json = (f) => JSON.parse(readFileSync(f, 'utf8'))
  const jobs = {
    sheet: () => args.filter((a) => !a.startsWith('--')).flatMap((f) => sheetProblems(readFileSync(f, 'utf8'), dirname(f)).map((p) => `${basename(f)}: ${p}`)),
    fit: () => fitReportProblems(json(args[0])),
    look: () => lookStateProblems(json(args[0])),
    drivers: () => driverProblems(json(args[0])),
    intake: () => {
      const i = args.indexOf('--inventory')
      if (i < 0) return intakeProblems(args[0], [])
      const f = args[i + 1]
      if (!f || f.startsWith('--')) return ['--inventory needs the path of the fit measure.json']
      let inventory
      try { inventory = bodyInventory(json(f)) } catch (e) { return [`--inventory ${f} cannot be read: ${e.message}`] }
      return intakeProblems(args[0], inventory)
    },
    cards: () => sceneCardProblems(args[0]),
    inputs: () => {
      const root = at('--root')[0], f = args[0]
      if (!root) return ['--root <dir> is needed (input and base paths start there)']
      if (!existsSync(f)) return [`${f}: no such file`]
      const text = readFileSync(f, 'utf8'), out = inputsProblems(text, resolve(root))
      if (!out.length) note = `: ${inputRows(text).length} input(s)`
      return out
    },
    pregate: () => {
      const stage = at('--stage')[0], roots = at('--root').map((r) => resolve(r))
      if (!['plan', 'gate'].includes(stage)) return ['--stage plan|gate is needed']
      if (!roots.length) return ['--root <project files folder> is needed (the first root holds PREGATE-DOCS.md)']
      const { problems, noList, noRows } = pregateCheck(resolve(args[0]), stage, roots)
      const notes = [noList && 'no PREGATE-DOCS.md: the doc set was the builder\'s choice', noRows && 'no OWNER-REGRESSIONS.md'].filter(Boolean)
      if (!problems.length && notes.length) note = ` (${notes.join('; ')})`
      return problems
    },
    rows: () => {
      const f = resolve(args[0])
      if (!existsSync(f)) return [`${f}: no such file`]
      const list = ownerRows(readFileSync(f, 'utf8'))
      const out = [...list.problems]
      if (args.includes('--run')) {
        const root = at('--root')[0]
        if (!root) return [...out, '--root <dir> is needed with --run (the commands run from there)']
        out.push(...runOwnerRows(list.active, resolve(root)))
      }
      if (!out.length) note = `: ${list.active.length} active, ${list.retired.length} retired, list ${list.sha8}${args.includes('--run') ? `, ${list.active.filter((r) => r.kind === 'cmd').length} commands run` : ''}`   // only --run prints the commands count: a code report quotes that line
      return out
    },
    retired: () => {
      const ri = args.indexOf('--rules')
      const rules = ri >= 0 ? args[ri + 1] : fileURLToPath(new URL('..', import.meta.url))
      if (!rules || rules.startsWith('--')) return ['--rules needs the claude-setup root folder']
      const pos = args.filter((a, i) => a !== '--rules' && (ri < 0 || i !== ri + 1))
      const r = retiredCheck(pos[0], pos.slice(1), rules)
      if (!r.problems.length) note = r.ok.slice('retired'.length)
      return r.problems
    },
    previews: () => stalePreviews(args[0]).map((s) => {
      if (args.includes('--fix')) { const r = refreshPreview(s.final); return r.ok ? null : `${s.dir}: could not refresh thumb.jpg (${r.why})` }
      return `${s.dir}: thumb.jpg is older than ${s.finals.join(', ')} (run with --fix)`
    }).filter(Boolean),
  }
  if (!jobs[cmd] || !args.length) { console.error('usage: pipeline-gates.mjs sheet|fit|look|drivers|previews|intake|cards|pregate|rows|retired|inputs <file or dir> [--rules <root>] [--fix | --inventory <measure.json>] [--fix]'); return 2 }
  let note = ''
  const problems = jobs[cmd]()
  for (const p of problems) console.log(`RED ${p}`)
  console.log(problems.length ? `RESULT RED ${cmd}: ${problems.length} problem(s)` : `OK ${cmd}${cmd === 'pregate' ? ` ${args[args.indexOf('--stage') + 1]}` : ''}${note}`)
  return problems.length ? 1 : 0
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))

#!/usr/bin/env node
// The first command of a thread (#1033, plan "Lean setup", S3a). Nothing calls it before #1015.
//   start.mjs <file with the brief>   prints the role file and the task, writes the start record
//   start.mjs coordinator | none      a chat without a brief
//   start.mjs correction "<link>"     a correction by yskills that arrives later
// The brief comes from a file, never from the shell's input: the hook reads the whole command, and a brief may name a merge or a checkout page.
// It reads the brief as text and needs no transcript. Every reader below is the hook's own (rule-guard.mjs, team-guard.mjs), so both see the same role.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cardHash, logStart, refreshCard, refreshIssues, refreshSettled } from './card-render.mjs'
import { cardOnDisk, fetchItem, itemFrame, itemToken, normStamp, planIssues, roleOf, sessionFile, setupRoot, skillStatus, stripTags, targetAbsent, threadReceipt, topicPlaybook, unfix, wanted } from './rule-guard.mjs'
import { CHECKLISTS, TEMPLATE_HASHES, badRole, badTeam, badTopic, classify, guardVersion, planProblem } from './team-guard.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const NONE = 'none'
const CHATS = new Map([['coordinator', 'Role: Project Manager'], [NONE, 'Role: none']])
const OUT_MAX = 27_000 // a command's output is cut at 30,000 characters
const ITEM_MIN = 3000 // what the issue gets even next to the longest role file
const SUBAGENTS = 'Your subagents never run this command: they share your session, and their role stands in their own prompt.'
const USAGE = `usage: node ~/.claude/claude-setup/start.mjs <file with your brief>, or coordinator, or none, or correction "<link of his message>"
Write the brief word for word into a file of your own in the temp folder (Write tool), then pass its path. ${SUBAGENTS}`
const ASK = 'Nothing was recorded. Do not pick a role yourself: ask the coordinator in one line which role you are (message_coordinator), then run this again with the corrected brief.'

const read = (f) => { try { return readFileSync(f, 'utf8').replace(/\r/g, '') } catch { return '' } }
const decode = (t) => t.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
const messageIds = (t) => String(t).match(/cmsg_\w+/g) ?? []

// ---- the record: which role this session has. It stands beside the role file that the checks read. The kind is `start-record`, because the hook of
// today keeps an empty mark named claude-setup-start-<session> in the same folder and writes it again.
export const recordFile = (session, env = process.env) => sessionFile('start-record', session, env)
export const readRecord = (session, env = process.env) => { try { return JSON.parse(read(recordFile(session, env))) } catch { return null } }
const save = (session, record, env) => {
  const file = recordFile(session, env)
  writeFileSync(`${file}.new`, `${JSON.stringify(record)}\n`)
  renameSync(`${file}.new`, file)
}
// The first role stays, whoever wrote it: this command or a hook. Returns the record that holds, or the role that refuses this one.
export function claim(session, entry, env = process.env) {
  const stamp = sessionFile('role', session, env)
  const kept = readRecord(session, env), held = kept?.role || read(stamp).trim()
  if (held && held !== entry.role) return { refused: held }
  if (!kept) save(session, entry, env)
  if (entry.role !== NONE) writeFileSync(stamp, entry.role)
  return { record: kept ?? entry, first: !kept }
}
export function addCorrection(session, link, env = process.env) {
  const ids = messageIds(link)
  if (!ids.length) return `start: no message id in "${String(link ?? '').slice(0, 80)}". Pass the link of his message in quotes, with its cmsg_... id.\n${USAGE}`
  const record = session && readRecord(session, env)
  if (!record) return 'start: this session has no start record yet. Run start.mjs with your brief first, then this again.'
  const known = (record.corrections ?? []).flatMap(messageIds)
  if (!ids.every((id) => known.includes(id))) save(session, { ...record, corrections: [...(record.corrections ?? []), link] }, env)
  return null
}

// ---- the brief
const plainOf = (brief) => brief.replace(/[*_`]/g, '')
const line = (text, key) => { const v = text.match(new RegExp(`^[ \\t>-]*${key}:[ \\t]*([^\\n]*)`, 'im'))?.[1].trim() ?? ''; return /^<[^>]*>$/.test(v) ? '' : v }
function stampOf(plain) {
  const named = plain.match(/^[\s>-]*Role:[ \t]*([^\n]*)/m)?.[1].trim() ?? '' // the same line roleOf takes
  const part = (key, form) => named.match(new RegExp(`\\b${key}:[ \\t]*(${form})\\b`, 'i'))?.[1] ?? line(plain, key).match(new RegExp(`^${form}\\b`, 'i'))?.[0] ?? ''
  return { named, kit: part('Kit', '[a-z][\\w-]*').toLowerCase(), size: part('Size', '[SML]').toUpperCase() }
}
// A template line with its <placeholder> is no correction; a link in <...> is one.
const correctionsOf = (brief) => {
  const found = [...brief.matchAll(/^[ \t>*_`-]*Owner correction:[*_`]*[ \t]*([^\n]*)$/gim)].map((m) => m[1].replace(/<(https?:\/\/[^>\s]+)>/gi, '$1').trim())
  return [...new Set(found.filter((v) => v && !v.includes('<')))]
}
// The lines the brief lacks, by who fills them. The item may hold Sheet, Target image, Source and Level; no other line of it counts (#539, #762).
function gapsOf(brief, stamp, item, root, cwd) {
  const held = String(item?.body ?? '').replace(/^([ \t>-]*)target_image:/gim, '$1Target image:').match(/^[ \t>-]*(?:Sheet|Target image|Source|Level):[^\n]*/gim) ?? []
  const { judgment, recoverable, derived } = classify([brief, ...held].join('\n'))
  const lacks = [!stamp.kit && 'Kit: <kit>', !stamp.size && 'Size: <S|M|L>'].filter(Boolean)
  return {
    keys: [...lacks.map((l) => l.split(':')[0]), ...judgment.map((f) => f.key), ...recoverable.map((f) => f.key)],
    mine: [...recoverable, ...derived].map((f) => f.fill),
    theirs: [...lacks, ...judgment.map((f) => f.tpl)],
    unfit: [stamp.kit && badTeam(brief, read(join(root, 'docs', 'TEAMS.md'))), badTopic(brief, read(join(root, CHECKLISTS))), planProblem(brief, cwd)].filter(Boolean),
  }
}

// ---- what it prints
function skillLines(names, status) {
  if (status.unknown) return ['Skills and the files you never write: not known here, because there is no claude-setup checkout. add_repo yverse-studio/claude-setup, then run this again.']
  if (!names.length) return ['Skills: this role names none.']
  const files = status.missing.filter((m) => m.path).map((m) => m.path), bare = status.missing.filter((m) => !m.path).map((m) => m.name)
  return [
    status.loaded.length && `Load now (Skill tool): ${status.loaded.map((n) => status.listed[n] ?? n).join(', ')}.`,
    files.length && `These skills cannot load here, so read their files of claude-setup now: ${files.join(', ')}.`,
    bare.length && `No file found for: ${bare.join(', ')}.`,
  ].filter(Boolean)
}
// The rows handsOff refuses by (docs/hands-off.md).
function neverWrites(role, root) {
  const rows = read(join(root, 'docs', 'hands-off.md')).split('\n').map((l) => l.split('|').map((c) => c.trim())).filter((c) => c.length > 4 && c[1].toLowerCase() === role.toLowerCase())
  return rows.length ? [`You never write a file named with ${rows.map((c) => `"${c[2]}" (the ${c[3]})`).join(', ')}: call that role as its own subagent (docs/hands-off.md).`] : []
}
function itemText(brief, item, room) {
  if (!item) return itemToken(brief) === 'new' ? 'Item: new, so there is no issue yet: the brief is your task.' : 'The brief names no item: the brief is your task.'
  const way = item.ref.startsWith('M') ? 'PLAN.json in the project files' : `gh api repos/${item.repo ?? '<owner>/<repo>'}/issues/${item.ref.split('#')[1]} --jq .body`
  if (item.error) return `The text of ${item.ref} is missing (${item.error}). Go on, and read it yourself before you build: ${way}`
  const cap = Math.max(ITEM_MIN, room), text = itemFrame(item, cap)
  const lost = item.body.slice(0, cap).split('\n').length - (text.split('\n').length - 4) // the frame adds four lines and drops what poses as a hook or a frame mark
  return [
    text,
    lost > 0 && `${lost} line${lost === 1 ? '' : 's'} of the text named a hook or a frame mark and ${lost === 1 ? 'is' : 'are'} left out. See the original: ${way}`,
    item.body.length > cap && `The text is cut after ${cap} of ${item.body.length} characters. Read all of it before you build: ${way}`,
  ].filter(Boolean).join('\n')
}
// What a second call says where its brief and the record differ.
function differs(record, entry) {
  const other = ['kit', 'size', 'item'].filter((k) => entry[k] && entry[k] !== record[k]).map((k) => `${k} ${record[k] || 'not named'}, not ${entry[k]}`)
  const late = entry.corrections.filter((c) => !messageIds(c).every((id) => (record.corrections ?? []).flatMap(messageIds).includes(id)))
  return [
    `Recorded ${record.at}; the first record stays${other.length ? `: ${other.join(', ')}. Another task is another thread: ask the coordinator` : ''}.`,
    ...late.map((c) => `This correction is new and not recorded: start.mjs correction "${c}"`),
  ]
}

// ---- the project folder: the start log first, so ISSUES.md shows this item in work, then the coordinator's card and lists. The first read of that mount
// takes a fresh container up to 30 seconds, so a child of its own does it (as deferStart, #742) and nobody waits. A checkout holds no docs/ beside its
// guards, so it never renders the card: a branch would write its own rules into every project chat.
export function refresh(info) {
  logStart(info)
  refreshCard(here)
  refreshIssues(() => planIssues(process.cwd(), 4000))
  refreshSettled()
}
function defer(info, env) {
  if (env.CLAUDE_SETUP_DEFER === 'skip') return
  if (env.CLAUDE_SETUP_DEFER === 'wait') return refresh(info)
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'refresh', JSON.stringify(info)], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref()
}

async function start(arg, { env = process.env, cwd = process.cwd() } = {}) {
  const chat = CHATS.get(arg), raw = chat ?? (arg ? read(arg) : '')
  if (!raw.trim()) return { error: arg ? `start: ${arg} cannot be read or is empty.\n${USAGE}` : USAGE }
  const root = setupRoot(cwd), teams = read(join(root, 'docs', 'TEAMS.md'))
  if (!teams) return { error: `start: docs/TEAMS.md of claude-setup is not here (${root}). add_repo yverse-studio/claude-setup, then run this again.` }
  const brief = normStamp(unfix(stripTags(decode(raw)))), plain = plainOf(brief), stamp = stampOf(plain)
  const none = /^none\b/i.test(stamp.named), found = none ? null : roleOf(brief, teams)
  const wrong = none ? null : badRole(brief, teams) ?? (found?.row ? null : 'the brief names no role')
  if (wrong) return { error: `start: ${wrong}. ${ASK}` }

  const role = none ? NONE : found.name, session = env.CLAUDE_CODE_SESSION_ID
  const entry = { session, at: new Date().toISOString(), role, kit: stamp.kit, size: stamp.size, item: itemToken(brief) ?? '', model: line(plain, 'Model'), corrections: correctionsOf(brief) }
  const { refused, record, first } = session ? claim(session, entry, env) : { record: entry }
  if (refused) return { error: `start: this session is already the ${refused}. One thread has one role, so nothing changed. Work for another role goes to the coordinator (message_coordinator).` }

  const item = chat ? null : fetchItem(brief, cwd)
  const gaps = chat || none ? { keys: [], mine: [], theirs: [], unfit: [] } : gapsOf(brief, stamp, item, root, cwd)
  const roleText = none ? '' : read(join(root, found.path ?? ''))
  const topic = role === 'Reviewer' ? await topicPlaybook(brief, root) : null
  const checkout = existsSync(join(root, 'config', 'plugins.json'))
  const names = checkout && !topic ? wanted(root, roleText, brief) : []
  const status = checkout ? skillStatus(names, { root, cwd }) : { loaded: [], listed: {}, missing: [], unknown: true }
  const picture = chat ? null : [brief, String(item?.body ?? '')].map((t) => targetAbsent(t, cwd)).find(Boolean)
  const head = [
    none ? 'start: you have no role. Do the one small task you were given; when it grows, ask the coordinator for a role.' : `start: you are the ${role}${chat ? '' : ' of this task'}, one role only (docs/TEAMS.md, Coordinator or thread). ${found.row}${found.decides}`,
    ...(!session ? ['There is no session id here (CLAUDE_CODE_SESSION_ID), so nothing is recorded.'] : first ? [`Recorded for this session: ${['kit', 'size', 'item', 'model'].map((k) => `${k} ${entry[k] || 'not named'}`).join(', ')}${entry.corrections.length ? `, owner correction ${entry.corrections.join(' ')}` : ''}.`] : differs(record, entry)),
    ...(none ? [] : [...skillLines(names, status), ...neverWrites(role, root)]),
    picture && `Picture: ${picture} is not on this machine. Open it first (project files or the laptop) or ask the coordinator one line; build nothing before you have seen it.`,
    gaps.mine.length && `Missing in the brief, yours to fill (name them in your first checklist line): ${gaps.mine.join(' | ')}`,
    gaps.theirs.length && `Missing in the brief, the coordinator decides (send all in one message_coordinator, go on with what does not hang on them): ${gaps.theirs.join(' | ')}`,
    gaps.unfit.length && `Does not fit (same message to the coordinator): ${gaps.unfit.join(' | ')}`,
    SUBAGENTS,
  ].filter(Boolean).join('\n')
  const book = none ? '' : topic ? topic.text : roleText.trim() ? `===== ${found.path} =====\n${roleText.trim()}` : `Your role file ${found.path} is not here: add_repo yverse-studio/claude-setup and read it before any other work.`
  const task = chat ? '' : itemText(brief, item, OUT_MAX - head.length - book.length)
  console.log([head, book, task].filter(Boolean).join('\n\n'))
  const card = existsSync(join(here, 'docs', 'TEAMS.md')) ? cardHash(here) : cardOnDisk(env) // the one the refresh leaves there
  if (first) {
    const typed = !chat && !TEMPLATE_HASHES.includes(line(plain, 'Template').match(/\b[0-9a-f]{8}$/i)?.[0])
    defer({ session, role, kit: entry.kit, size: entry.size, item: entry.item, guard: guardVersion(here).match(/Guards in this session: (\w+)/)?.[1] ?? '', card, outcome: typed ? 'typed' : gaps.keys.length ? 'repaired' : 'clean', reasons: [...(typed ? ['no valid Template line'] : []), ...gaps.keys] }, env)
  }
  if (!chat && !none) {
    const receipt = threadReceipt(role, brief, '', ['CLAUDE.md', 'docs/TEAMS.md'].map((f) => read(join(root, f))).join('\n'), status, card)
    console.log(`\nYour first reply to yskills opens with this line: ${names.length ? receipt.replace('skills: none', 'skills: <the ones you loaded>') : receipt}`)
  }
  return {}
}

async function main([arg, link]) {
  if (arg === 'refresh') return refresh(JSON.parse(link ?? 'null'))
  const error = arg === 'correction' ? addCorrection(process.env.CLAUDE_CODE_SESSION_ID, link) : (await start(arg)).error
  if (error) { console.error(error); process.exitCode = 1 } else if (arg === 'correction') console.log('Correction recorded. Its row in OWNER-REGRESSIONS.md comes before your Done: (gate.md, Owner regression rows).')
}
if (/(^|[\\/])start\.mjs$/.test(process.argv[1] ?? '')) main(process.argv.slice(2))

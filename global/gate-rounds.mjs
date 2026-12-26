#!/usr/bin/env node
// Hard gate round counter (yskills 2026-11-12: a PR ran 11 rounds, nothing counted). The one home of the rule is operator/gate.md (Rounds).
// The counter is a ledger file per asset (a PR or any named asset) in the project's shared folder, so a fresh thread goes on
// from it. rule-guard calls gateStep (PreToolUse) and gateBrief (UserPromptSubmit); this file is also the CLI threads use.
//   failed rounds in a row: 3 free (pass 4.5, important 4.8), 3 more with a Fable director, then a card to yskills
// CLI: gate-rounds.mjs status|check|init|direct|card|picture|waive <asset> ...   (usage text below)
// Fail closed: a gate-shaped call whose check throws is refused. CLAUDE_SETUP_RULE_GUARD=off turns the hook (not the CLI) off.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, normalize, posix } from 'node:path'
import * as rules from './rule-guard.mjs' // ownerRows, ownerRowProblems (#867); a namespace, so an older rule-guard without them only skips the rows check

export const THRESHOLD = 4.5
export const IMPORTANT_THRESHOLD = 4.8
export const FREE_ROUNDS = 3 // fails in a row that need nothing
export const DIRECTED_ROUNDS = 6 // the next 3 need a Fable director, then a card
export const CARD_ROUNDS = 3 // a card to yskills opens three more rounds
export const DIRECTOR = 'fable' // the tier; the id is in docs/TEAMS.md (Models line)

const read = (f) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
export const threshold = (important) => (important ? IMPORTANT_THRESHOLD : THRESHOLD)

export function ledgerDir(env = process.env) {
  if (env.CLAUDE_SETUP_GATE_DIR) return env.CLAUDE_SETUP_GATE_DIR
  return existsSync('/mnt/project-files') ? '/mnt/project-files/gate' : join(env.CLAUDE_SETUP_HOME || homedir(), '.claude', 'claude-setup', 'gate')
}
const fileOf = (dir, asset) => join(dir, `${String(asset).toLowerCase().replace(/#0+(?=\d)/, '#').replace(/[^\w.-]+/g, '_')}.json`) // one key for the CLI, the brief check and the hook
const blank = (asset) => ({ asset, rounds: [], important: false, passed: false, director: null, card: null, picture: null, waived: null })

// A missing file is a new asset; a file that exists but does not parse throws (never a silent reset of the counter).
export function readLedger(dir, asset) {
  const f = fileOf(dir, asset)
  if (!existsSync(f)) return blank(asset)
  return { ...blank(asset), ...JSON.parse(readFileSync(f, 'utf8')) }
}
export function writeLedger(dir, ledger) {
  mkdirSync(dir, { recursive: true })
  const f = fileOf(dir, ledger.asset)
  writeFileSync(`${f}.${process.pid}.tmp`, `${JSON.stringify(ledger, null, 2)}\n`)
  renameSync(`${f}.${process.pid}.tmp`, f)
}
export const lastRound = (l) => l.rounds.at(-1)?.n ?? 0

// ---- who sent a transcript row (M53, gate round 11 of #474): the text says who wrote it, the origin says who delivered it. A thread can
// schedule its own prompt (CronCreate, ScheduleWakeup, send_later); the harness then writes that text as an isMeta user row, word for word.
// Nothing a thread can schedule or type carries the projects server's origin. One definition each; rule-guard uses these.
// A scheduled or notification-driven row: a cron or wakeup (turnOrigin scheduled, wakeupSource), or a send_later notification (live 2026-11-12:
// turnOrigin task_notification, origin task-notification with no projects-relay subkind). None of them is a person or the coordinator.
export const selfScheduled = (r) => r?.turnOrigin === 'scheduled' || r?.turnOrigin === 'task_notification' || !!r?.wakeupSource
  || (r?.origin?.kind === 'task-notification' && r.origin.subkind !== 'projects-relay')
export const fromProjects = (r) => {
  const o = r?.type === 'attachment' ? r.attachment?.origin : r?.origin
  return o?.kind === 'task-notification' && o?.subkind === 'projects-relay' && !selfScheduled(r)
}
// yskills' "stop", "stopp", "pause", "halt" (the stop note of the prompt hook, and no answer to a card).
// yskills' own message: the app writes it with origin {kind: 'human'} (real row, M53 slice 2: a tap on a card, scripts/fixtures/m53/real-human-rows.jsonl).
// A thread's scheduled prompt carries none; the scheduled markers veto even a row that claims it.
// A tap that arrives while a turn runs is stored as a queued_command attachment (real row 2026-12-20): origin human at attachment.origin, commandMode prompt, no isMeta,
// and the platform's verifiedSlackHumanTurn or projectsUserTurn flag. A scheduled prompt that lands mid-turn carries none of these.
export const fromHuman = (r) => !selfScheduled(r) && (r?.type === 'user'
  ? r.origin?.kind === 'human' && r.turnOrigin === 'human'
  : r?.type === 'attachment' && r.attachment?.type === 'queued_command' && r.attachment.origin?.kind === 'human' && r.attachment.commandMode === 'prompt' && r.attachment.isMeta !== true
    && (r.attachment.verifiedSlackHumanTurn === true || r.attachment.projectsUserTurn === true))
export const STOP_WORD = /^\W*(stop+|stopp+|pause|halt)\W*$/i

// ---- grants (security review 2026-11-12, finding 1): the proofs for init, direct, card, picture and waive are read by the hook, and the
// CLI refuses those verbs without the short grant the hook leaves after it checked them. A call that bypasses the hook (a copy of this
// file, node -e, an import) reaches the CLI without a grant and is refused there too, so the filename in argv is no longer the lock.
export const GRANTED = ['init', 'direct', 'card', 'picture', 'waive', 'record', 'post']
const BODIED = ['record', 'post', 'direct'] // the grant carries the digest of the body the hook read (#508); direct's body is its --plan file
const bodyOf = (verb, rest) => verb === 'direct' ? rest[rest.indexOf('--plan') + 1] : rest[rest.indexOf('--body-file') + 1]
// A named asset is plain word characters: no slash, space or #, so it cannot spell a PR ledger (owner/repo#n and "owner/repo n" share one file key).
export const namedProblem = (asset) => /^[\w.-]+$/.test(String(asset)) && !/_\d+$/.test(String(asset)) ? null : 'record: only a plain named asset (letters, digits, - . _; not ending in _<number>, no owner/repo#n); a PR verdict goes through "post" or the comment tool (gate.md, Rounds)'
// The CLI builds the same key, so a flag the hook could not read ($'--head') finds no grant.
const grantRef = (verb, rest, ref) => verb === 'init' ? `${flag(rest, '--round') ?? ''} ${flag(rest, '--head') ?? ''}`.trim() : BODIED.includes(verb) ? bodyOf(verb, rest) : ref
export const GRANT_SECONDS = 120
const grantFile = (dir, verb, asset) => join(dir, 'grants', `${verb}.${basename(fileOf(dir, asset))}`)
// The hook reads the command before the shell expands it, the CLI after: both sides key the grant on the same form (gate round 1 of the #450 re-land).
export const grantKey = (ref, home = homedir()) => { const v = String(ref ?? '').trim().replace(/^(['"])(.*)\1$/, '$2'); return v ? normalize(v.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home)) : '' }
// A record grant also carries the sha256 of the body the hook read (security review 2026-11-12, round 2, finding 2), so the body cannot be
// swapped before the CLI reads it; without a digest it opens nothing.
export const digest = (text) => createHash('sha256').update(String(text)).digest('hex')
export function issueGrant(dir, verb, asset, ref, now = Date.now(), body = null) {
  mkdirSync(join(dir, 'grants'), { recursive: true })
  writeFileSync(grantFile(dir, verb, asset), `${JSON.stringify({ verb, asset: String(asset).toLowerCase(), ref: grantKey(ref), exp: now + GRANT_SECONDS * 1000, ...(body === null ? {} : { sha: digest(body) }) })}\n`)
}
export function takeGrant(dir, verb, asset, ref, now = Date.now(), body = null) {
  const f = grantFile(dir, verb, asset)
  let g
  try { g = JSON.parse(readFileSync(f, 'utf8')) } catch { return false }
  try { unlinkSync(f) } catch { /* already taken */ }
  const sameBody = !BODIED.includes(verb) ? true : typeof g.sha === 'string' && body !== null && g.sha === digest(body)
  return g.exp > now && g.verb === verb && g.asset === String(asset).toLowerCase() && g.ref === grantKey(ref) && sameBody
}

// ---- who may post a verdict (finding 2): a verdict is counted only from a gate session (a gate role: Tester, Reviewer, Evaluator, Critic ...) or when the
// headline came out of a fresh reviewer subagent of this session (gate.md: S and M run in the author thread with one fresh code-reviewer).
// A Programmer that types its own "Gate 5/5" has neither, so it can neither pass nor merge itself.
const norm = (t) => String(t).replace(/[*_`#>\s]+/g, ' ').trim().toLowerCase()
// The headline line of a report: its first non-empty line, or the one after a single "Judged head" / "Head judged" sha line (gate.md, Rounds).
const SHA_LINE = /^[\s*_#>-]*(?:judged\s+head|head\s+judged)\b/i
export const leadLine = (t) => { const ls = String(t).split('\n').filter((l) => l.trim()); return (SHA_LINE.test(ls[0] ?? '') && ls.length > 1 ? ls[1] : ls[0]) ?? '' }
const HEADLINE_FIRST = 'headline first: "Gate <score>/5 (<size>, round <n>)" is the first line of the report, or the line right after one "Judged head <sha>" line; move it up'
export const GATE_ROLE = /^(tester|reviewer|security|legal|playtester|hook checker|critic|story editor|evaluator)$/i // the list of rule-guard's GATE_ROLES (a test keeps them equal); exact Roster name from the role stamp, never a prefix (security review 2026-11-12)
// Real reviewer agents only (an invented subagent_type does not vouch), the verdict must open the reviewer's own result, and the prompt the
// builder gave it must not already contain that verdict (security review 2026-11-12, finding 2: a self-attested proof).
export const REVIEWER = /^(code-reviewer|evaluator|security-reviewer|typescript-reviewer|vue-reviewer|database-reviewer|design-critic|legal-reviewer|red-team)$/
export function reviewerProof(body, calls = []) {
  const line = norm(leadLine(body))
  const lead = (t) => norm(leadLine(t))
  return !!line && calls.some((c) => /^(Agent|Task)$/.test(c.name) && REVIEWER.test(String(c.input?.subagent_type ?? '')) && (lead(c.result) === line || (c.report && lead(c.report) === line)) && !norm(c.input?.prompt ?? '').includes(line))
}
// Cloud director (model unknown): the whole plan came out of this session's Agent call on Fable, whose prompt held neither the plan's first
// line, any plan line of 40+ characters, nor the --plan path or file name (a Fable told to echo the plan is no director). Limit (#1025): a
// Fable told to echo a file under another name still passes.
export function directorProof(plan, calls = [], file = '') {
  const text = norm(plan), names = [file, basename(String(file))].map((n) => String(n).toLowerCase()).filter((n) => n.length > 2)
  const lines = [norm(leadLine(plan)), ...String(plan).split('\n').map(norm).filter((l) => l.length >= 40)].filter(Boolean)
  return text.length >= 200 && calls.some((c) => { const p = String(c.input?.prompt ?? ''); const ran = c.reportModel || c.resolvedModel || c.input?.model // the harness's model of the run first, the asked one only when it names none
    return /^(Agent|Task)$/.test(c.name) && !c.error && /fable/i.test(String(ran ?? '')) && [c.result, c.report].some((t) => norm(t ?? '').includes(text)) && !lines.some((l) => norm(p).includes(l)) && !names.some((n) => p.toLowerCase().replace(/\\/g, '/').includes(n.replace(/\\/g, '/'))) })
}
export function authorProblem(body, ctx = {}) {
  if (GATE_ROLE.test(ctx.role ?? '') || reviewerProof(body, ctx.calls ?? [])) return null
  const line = norm(leadLine(body))
  const scripted = !!line && (ctx.calls ?? []).some((c) => /^(Agent|Task)$/.test(c.name) && REVIEWER.test(String(c.input?.subagent_type ?? '')) && [c.result, c.report].some((t) => norm(leadLine(t ?? '')) === line) && norm(c.input?.prompt ?? '').includes(line))
  return `gate verdict: a verdict counts only from a gate session (a gate role: Tester, Reviewer, Critic ..., docs/TEAMS.md) or when its headline came out of a fresh reviewer subagent of this session (code-reviewer or evaluator). This session is ${ctx.role ? `the ${String(ctx.role).slice(0, 30)}` : 'not a gate role'} and no reviewer subagent returned this headline, so a builder cannot pass or merge its own work (gate.md, Rounds).${scripted ? ' A reviewer did return this headline, but the prompt you gave it already contained it; ask for the format with placeholders, never the finished headline.' : ''}${(ctx.calls ?? []).find((c) => c.unread) ? ` This session has more reviewer reports than the hook reads: only the newest ${(ctx.calls ?? []).find((c) => c.unread).unread} are read, so a verdict from an older reviewer is not seen. Run a fresh reviewer subagent, then post its headline.` : ''}`
}

// "Gate 4.2/5 (L, round 3) [important]" or "Gate 5/5 (S, round 1)" or "Gate fail, round 2".
// Only a line that STARTS with "Gate <score>/5", "Gate fail" or "Gate pass" is a verdict; "the gate flagged ... round 1" is talk.
const HEADLINE = /^[\s*_#-]*Gate\s+(?:(\d(?:[.,]\d+)?)\s*\/\s*5|(fail(?:ed)?)|(pass(?:ed)?))\b(?:[^\n]*?\b(?:round|runde)\s+(\d+))?/i
// A verdict opens the post (the first non-empty line, never a quoted older one); without a number it is the next round (parseHeadline's round null).
export function parseHeadline(text) {
  const line = leadLine(text)
  const m = line.match(HEADLINE)
  if (!m) return null
  const score = m[1] !== undefined ? Number(m[1].replace(',', '.')) : m[3] ? 5 : null
  return { round: m[4] === undefined ? null : Number(m[4]), score, text: m[1] ?? null, important: /\b(important|risky|wichtig)\b/i.test(line) }
}
const lastPass = (l) => !!l.rounds.at(-1)?.pass
export const POLISH_ROUNDS = 2
// Failed rounds in a row before this one: what the director and card walls count.
const trailingFails = (l, before = Infinity) => { const rs = l.rounds.filter((r) => r.n < before); return rs.length - 1 - rs.findLastIndex((r) => r.pass) }
// A director counts only when recorded after the last pass.
const directed = (l) => !!l.director && l.director.round > (l.rounds.findLast((r) => r.pass)?.n ?? 0)
// Rounds after the first pass, pass or fail.
const fixRounds = (l) => { const i = l.rounds.findIndex((r) => r.pass); return i < 0 ? 0 : l.rounds.length - i - 1 }

// ---- merge-only re-gate: the PR's added and removed lines at the new head equal those at the passed head, read from GitHub, never from a claim.
// The head a verdict names in its first lines: "Judged head <sha>", else "head <sha>" in the headline.
export const judgedHead = (t) => { const x = String(t).replace(/[\x60*_]/g, '').split('\n').filter((s) => s.trim()).slice(0, 3).join('\n'); return (x.match(/^[ \t#-]*(?:judged\s+head|head\s+judged)\W*([0-9a-f]{7,40})\b/im) ?? leadLine(x).match(/\bhead\W+([0-9a-f]{7,40})\b/i))?.[1].toLowerCase() ?? null }
export function patchSig(cmp) {
  const files = cmp?.files
  if (!Array.isArray(files) || !files.length || files.length >= 300) return null
  const rows = []
  for (const f of files) {
    if (typeof f.patch === 'string') rows.push([f.filename, f.status, f.previous_filename ?? '', f.patch.split('\n').filter((x) => /^[+-]/.test(x)).join('\n')])
    else if (f.sha) rows.push([f.filename, f.status, f.previous_filename ?? '', `blob ${f.sha}`]) // binary
    else return null
  }
  return JSON.stringify(rows.sort())
}
export function mergeOnly(oldCmp, newCmp) { const a = patchSig(oldCmp); return a !== null && a === patchSig(newCmp) }
// All calls side by side under one deadline, asked once per process. A string answer says why there is none.
const GH_ALL = 'const{execFile:x}=require("child_process");Promise.all(process.argv.slice(1).map((p)=>new Promise((y,n)=>x("gh",["api",p],{maxBuffer:6e7},(e,o,t)=>e?n(e.code==="ENOENT"?"gh is not installed":"gh says: "+t.trim().split("\\n")[0].slice(0,120)):y(JSON.parse(o)))))).catch(String).then((r)=>process.stdout.write(JSON.stringify(r)))'
const asked = new Map()
function ghAll(paths, env, ms) {
  const key = [env.PATH, ...paths].join('|')
  if (!asked.has(key)) {
    let a
    try { a = JSON.parse(execFileSync(process.execPath, ['-e', GH_ALL, ...paths], { env, encoding: 'utf8', timeout: ms, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2e8 })) } catch (e) { a = e.code === 'ETIMEDOUT' ? 'GitHub was not reached in time; post again' : 'the GitHub answer is unreadable' }
    asked.set(key, a)
  }
  return asked.get(key)
}
// 1.5 s, less when this hook process (5 s in all) is already late.
export const hookMs = (used = process.uptime() * 1000) => Math.round(Math.max(1, Math.min(1500, 4500 - used)))
const PR_REF = /^([\w.-]+\/[\w.-]+)#(\d+)$/
// head: the PR's real head when it is the judged one; same: only main moved since old; why: no answer.
export function askGithub(asset, sha, old = null, env = process.env, ms = 1500) {
  const m = String(asset).match(PR_REF)
  if (!m || !sha) return { head: null, same: false }
  const cmp = `repos/${m[1]}/compare/`, a = ghAll([`repos/${m[1]}/pulls/${m[2]}`, ...(old ? [`${cmp}${old}...${sha}`, `${cmp}main...${old}`, `${cmp}main...${sha}`] : [])], env, ms)
  if (typeof a === 'string') return { why: a }
  const head = String(a[0].head?.sha).startsWith(sha) ? a[0].head.sha : null
  return { head, same: !!head && !!old && a[0].base?.ref === 'main' && a[1].status === 'ahead' && mergeOnly(a[2], a[3]) }
}
// null = sha is a commit inside the PR, no newer than its round (at).
function importProblem(asset, sha, at, env) {
  const [, repo, n] = String(asset).match(PR_REF) ?? [], pr = ghAll([`repos/${repo}/pulls/${n}`], env, 20000)
  const c = typeof pr === 'string' ? pr : ghAll([`repos/${repo}/compare/${sha}...${pr[0].head?.sha}`], env, 20000)
  if (typeof c === 'string') return c
  return /^(ahead|identical)$/.test(c[0].status) && Date.parse(c[0].base_commit?.commit?.committer?.date) <= Date.parse(at) ? null : 'that commit is not inside the PR, or newer than the round'
}

const cardOpen = (l, round) => !!l.card && round <= l.card.round + CARD_ROUNDS
const atLimit = (l, round) => round > lastRound(l) && fixRounds(l) >= POLISH_ROUNDS && !cardOpen(l, round)
// null = the round may happen; else the reason (gate.md, Rounds). limit: false = without the limit after a pass.
export function roundProblem(l, round, { limit = true, why = '' } = {}) {
  const last = lastRound(l)
  if (!Number.isInteger(round) || round < 1) return `round "${round}" is not a number`
  if (round > last + 1) return `round ${round} skips ahead: ${l.asset} stands at round ${last} in its ledger. Rounds count up by one per asset and never start over, a fresh thread goes on from the ledger (gate.md, Rounds).`
  if (round < last) return `round ${round} is behind the ledger (${l.asset} stands at round ${last}): the count belongs to the asset, never restarts (gate.md, Rounds).`
  if (limit && atLimit(l, round)) return `round ${round} of ${l.asset} would be a third fix round after a pass: the best passed version goes on (gate.md, Scored gates 6 and 7). Only a FAIL, a re-gate that just merged main, or a card to yskills counts.${why && ` Here: ${why}.`}`
  const fails = trailingFails(l, round)
  if (fails < FREE_ROUNDS) return null
  if (fails < DIRECTED_ROUNDS && !directed(l)) return `round ${round} of ${l.asset} needs a Fable director: the last ${fails} rounds in a row failed (${FREE_ROUNDS} are free). Ask the asset's Director thread (or the coordinator for one Fable thread when none exists); it runs "node ~/.claude/claude-setup/gate-rounds.mjs direct ${l.asset} --plan <file>" (only a Fable session can record it; in a cloud thread, a plan a Fable Agent wrote). The next 3 follow its plan (gate.md, Rounds).`
  if (fails >= DIRECTED_ROUNDS && !cardOpen(l, round)) return `round ${round} of ${l.asset} needs a card to yskills: the last ${fails} rounds in a row failed. Post ONE request_decision (what it does, why it fails, 2-3 ideas, one recommended), then "node ~/.claude/claude-setup/gate-rounds.mjs card ${l.asset} --ref <the card's cmsg id>" (gate.md, Rounds).`
  return null
}

export function recordRound(l, { round, score, important, heads = {} }, at = new Date().toISOString()) {
  const imp = l.important || !!important
  const pass = score !== null && (score >= 5 || score >= threshold(imp))
  const rounds = [...l.rounds.filter((r) => r.n !== round), { n: round, score, pass, at, ...heads }]
  return { ...l, important: imp, rounds, passed: rounds.some((r) => r.pass) }
}

export function mergeProblem(l) {
  if (l.waived) return null
  if (!l.rounds.length) return `${l.asset}: no gate round is counted for this PR, so it cannot merge (a merge cannot be taken back). The gate posts its verdict first, as "Gate <score>/5 (<size>, round <n>)" with the comment tool; then the merge works (gate.md, Rounds).`
  if (lastPass(l)) return null
  const r = l.rounds.at(-1)
  return `${l.asset}: the last gate round (${r.n}) scored ${r.score ?? 'no score'}, under ${threshold(l.important)}: no merge below the threshold, no exception. Fix it (next round ${r.n + 1}), or put ONE card to yskills; only his answer on it frees a merge (gate-rounds.mjs waive).`
}

// ---- picture card: a hub, start screen, main menu or art/visual style is shown as pictures from current games before anything is built. The hook does not
// guess whether a text means a NEW one: a text that names one at all carries a `Picture card:` line (the card link, or `none, because <reason>`).
const THING = /\b(?:hubs?|start[\s_-]*(?:screens?|bildschirm\w*)|(?:title|titel)[\s_-]*(?:screens?|bildschirm\w*)|main[\s_-]*menus?|haupt[\s_-]*men(?:ü|ue|u)\w*|art[\s_-]*styles?|visual[\s_-]*styles?|(?:kunst|grafik|art)[\s_-]*stil\w*|visuell\w*[\s_-]+stil\w*)(?![\p{L}\d])/iu
export const namesLook = (text) => THING.test(String(text).replace(/docker[\s_-]*hub|github[\s_-]*hub|hub\.docker\.com/gi, ''))
const PICTURE_LINE = /^[ \t>*_-]*Picture card:[ \t*_`]*(?:\[[^\]]*\]\()?(#?cmsg_\w+|https?:\/\/[^\s)]*cmsg_\w+[^\s)]*)/im
const PICTURE_NONE = /^[ \t>*_-]*Picture card:[ \t*_`]*none,[ \t]*because[ \t]+(?![<.\s])\S/im
export const pictureRef = (text) => String(text).match(PICTURE_LINE)?.[1] ?? null // a real card id, not any URL
export const pictureOk = (text) => !!pictureRef(text) || PICTURE_NONE.test(String(text))
const PICTURE_ASK = 'a `Picture card: <cmsg link>` line, or `Picture card: none, because <reason>` (gate.md, Picture card first)'

const num = (brief, key) => { const m = String(brief).replace(/[*_`]/g, '').match(new RegExp(`^[ \\t>-]*${key}:[ \\t]*([^\\n]*)`, 'im')); return m ? m[1].trim() : null }

// Thread side (UserPromptSubmit): the spawn brief's Round / Asset / Picture card lines against the ledger. '' = fine.
export function gateBrief(brief, { model = null, dir = ledgerDir() } = {}) {
  const roundText = num(brief, 'Round')
  const asset = num(brief, 'Asset')?.toLowerCase() ?? null
  const out = []
  if (roundText !== null) { // an Asset: line alone is fine
    const round = Number(roundText?.match(/^\d+/)?.[0])
    if (!roundText || !round) out.push('a gate-round brief needs a `Round: <n>` line')
    else if (!asset) out.push('`Round:` needs an `Asset: <owner/repo#pr | name>` line, the count belongs to the asset')
    else {
      const l = readLedger(dir, asset)
      const why = l.rounds.length ? roundProblem(l, round, { limit: false }) : round > 1 ? `${asset} has no ledger: import its history first with "gate-rounds.mjs init ${asset} --round ${round - 1}"` : null
      // The Fable Designer or Reviewer thread (the setup kit has no Designer) that becomes the director is the one start allowed to name a directed round before the director exists; a Fable Planner is not.
      const directorStart = /fable/i.test(model ?? '') && /^[ \t>-]*Role:[ \t]*(Designer|Reviewer)\b/im.test(String(brief).replace(/[*_`]/g, '')) && trailingFails(l) >= FREE_ROUNDS && trailingFails(l) < DIRECTED_ROUNDS && round === lastRound(l) + 1 && !directed(l)
      if (why && !directorStart) out.push(why)
    }
  }
  const block = out.length ? `Gate check (.claude/skills/operator/gate.md, Rounds): ${out.join('; ')}. Do no work: send this reason to the coordinator (message_coordinator), then stop.` : ''
  // The picture rule never stops a thread: the brief names a hub, start screen, main menu or art/visual style without the line, so the thread decides which it is.
  const note = namesLook(brief) && !pictureOk(brief) ? `Picture check (gate.md, Picture card first): this brief names a hub, start screen, main menu or art/visual style without ${PICTURE_ASK}. If it introduces a new one, do no work and tell the coordinator (message_coordinator); if it works on an existing one, go on and say so in your first reply.` : ''
  return [block, note].filter(Boolean).join('\n')
}

// ---- proofs the hook reads from the session's transcript
const cmsg = /#?(cmsg_\w+)/
export function cardProof(ref, calls) {
  const id = String(ref).match(cmsg)?.[1]
  return !!id && calls.some((c) => /request_decision|post_widget/.test(c.name) && c.result.includes(id))
}

// ---- #867 owner rows: a verdict that would be counted as a pass needs a green rows report when the project files hold OWNER-REGRESSIONS.md (gate.md, Owner regression rows).
// `Owner rows: <path>` (or `Build check: <path>`, slice 4) names the report; a verdict that names a `Pre-gate:` file takes its rows from that file. The list is read from the first root only, as in pregateCheck.
const ROWS_LINE = /^[ \t>*_-]*(?:Owner rows|Build check):[ \t*_`]*(\S+?)[ \t*_`]*$/im
const PREGATE_LINE = /^[ \t>*_-]*Pre-gate:[ \t*_`]*(?:(plan|gate)\s+)?(\S+?)[ \t*_`]*$/im
export function rowsProblem(body, env = process.env) {
  if (typeof rules.ownerRows !== 'function' || typeof rules.ownerRowProblems !== 'function') return null
  const roots = [env.CLAUDE_SETUP_PROJECT_FILES, '/mnt/project-files', '/mnt/attach/project-files'].filter((d) => d && existsSync(d))
  const listFile = roots[0] && join(roots[0], 'OWNER-REGRESSIONS.md')
  if (!listFile || !existsSync(listFile)) return null // no list, no rows check
  const list = rules.ownerRows(read(listFile))
  if (list.problems.length) return `gate owner rows: OWNER-REGRESSIONS.md is red (${list.problems[0]}); fix the list first (gate.md, Owner regression rows).`
  const ask = 'a counted PASS in a project with OWNER-REGRESSIONS.md carries a line `Owner rows: <path>` naming a report whose `## Owner rows` block is green (`Rows type: code|plan|build`, or the pre-gate file; gate.md, Owner regression rows)'
  const text = String(body ?? '').replace(/`/g, '')
  const named = text.match(ROWS_LINE)?.[1], pre = text.match(PREGATE_LINE)?.[2], preStage = text.match(PREGATE_LINE)?.[1]?.toLowerCase()
  const path = pre ?? named
  if (!path) return `gate owner rows: no "Owner rows:" line, so this pass is not counted: ${ask}.`
  const rel = (p) => { p = p.replace(/\\/g, '/'); for (const r of roots) { const rr = r.replace(/\\/g, '/').replace(/\/$/, ''); if (p.startsWith(`${rr}/`)) return p.slice(rr.length + 1) } return p }
  const safe = (p) => { p = rel(p).replace(/^\.\//, ''); return p && !/^([a-z]:)?\//i.test(p) && !p.split('/').includes('..') ? p : null }
  const file = safe(path)
  if (!file) return `gate owner rows: ${path} is not a path below the project files; ${ask}.`
  if (pre && named && safe(named) !== file) return `gate owner rows: this verdict names the pre-gate file ${pre}, so its rows come from that file, not from ${named} (a "Rows type:" report is for a result with no pre-gate file; gate.md, Owner regression rows).`
  const at = roots.map((d) => join(d, file)).find((f) => existsSync(f))
  if (!at) return `gate owner rows: ${path} does not exist below the project files; ${ask}.`
  const report = read(at)
  const ownType = (report.match(/^[ \t>*_-]*\**Type\**:\**[ \t]*(\w+)/im)?.[1] ?? '').toLowerCase()
  if (pre && !(rules.PREGATE_TYPES ?? []).includes(ownType)) return `gate owner rows: this verdict names the pre-gate file ${pre}, but that file has no pre-gate "Type:" line (${(rules.PREGATE_TYPES ?? []).join(', ')}); a "Rows type:" report cannot stand in for a pre-gate file (gate.md, Owner regression rows).`
  const size = (p) => { try { return readFileSync(p).length } catch { return 0 } }
  const isFile = (p) => { const f = safe(p); return !!f && [...roots, join(at, '..')].some((d) => size(join(d, f)) > 0) }
  const bad = rules.ownerRowProblems(report, list, { stage: pre && preStage === 'plan' ? 'plan' : 'gate', type: pre ? ownType : '', isFile }) // a pre-gate file is read at the stage the verdict names and as the type checked above (a verdict's own "Pre-gate: plan" is trusted like a Rows type: plan label); a Rows type: plan report is plan level by its type
  return bad.length ? `gate owner rows: ${path} is red, first problem: ${bad[0]}${bad.length > 1 ? ` (+${bad.length - 1} more)` : ''}. A pass is not counted until its rows block is green (gate.md, Owner regression rows).` : null
}

function verdictProblem(dir, asset, head, dry, body = '', env = process.env, ms = hookMs()) {
  const l = readLedger(dir, asset)
  if (head.score > 5) return `gate round counter: a score is out of 5, "${head.text}" is not a verdict`
  if (head.text && head.score < 5 && head.score >= threshold(l.important || head.important) && !/^\d[.,]\d\d$/.test(head.text)) return `gate round counter: a pass below 5 is written as the exact mean with two decimals, never rounded (4.46 is a fail, 4.50 a pass); "${head.text}" is refused (gate.md, Scored gates).`
  const round = head.round ?? lastRound(l) + 1
  const sha = judgedHead(body), last = l.rounds.at(-1), same = last?.n === round ? last : null
  let heads = { head: same?.head, named: same?.named } // named: not confirmed by GitHub
  if (same) { // posted again: one score, one head
    const was = same.head ?? same.named ?? 'none'
    if (same.score !== head.score) return `gate round counter: round ${round} of ${asset} is already in the ledger with score ${same.score ?? 'none'}; a round is scored once (gate.md, Rounds). The next verdict is round ${round + 1}.`
    if (sha && !was.startsWith(sha) && !sha.startsWith(was)) return `gate round counter: round ${round} of ${asset} judged head ${was.slice(0, 7)}, not ${sha.slice(0, 7)}; a new head is a new round.`
  } else {
    const bad = roundProblem(l, round, { limit: false })
    if (bad) return `gate round counter: ${bad}`
    const passes = recordRound(l, { ...head, round }).rounds.at(-1).pass, ask = passes && atLimit(l, round) // a FAIL is always counted
    const good = ask && l.rounds.findLast((r) => r.pass)
    const seen = sha && (!ask || good.head) ? askGithub(asset, sha, ask ? good.head : null, env, ms) : null
    if (ask && !seen?.same) return `gate round counter: ${roundProblem(l, round, { why: !sha ? 'the report names no "Judged head <sha>"' : !seen ? `the ledger holds no head for round ${good.n}; a gate role adds it: init ${asset} --round ${good.n} --head <full sha>` : seen.why ?? (!seen.head ? `${sha.slice(0, 7)} is not the head of the PR` : `the own lines of the PR differ from ${good.head.slice(0, 7)}, that head is not inside this one, or the PR is not on main`) })}`
    heads = seen?.head ? { head: seen.head } : { named: sha ?? undefined }
  }
  const next = recordRound(l, { ...head, round, heads })
  if (next.rounds.at(-1).pass) { const why = rowsProblem(body, env); if (why) return why }
  if (!dry) writeLedger(dir, next)
  return null
}
// ---- Bash, decided by command position (Fable director, gate round 4: regexes over the raw string cannot tell a command from quoted
// text, and each fix moved the line). One small tokenizer gives argv lists; text inside quotes, a commit message or an echo is data.
const base = (p) => String(p).split(/[\\/]/).pop().replace(/\.exe$/i, '')
const WRAPPERS = new Set(['env', 'command', 'sudo', 'time', 'nohup', 'exec', 'builtin'])
const WRITERS = new Set(['rm', 'unlink', 'shred', 'mv', 'tee', 'truncate', 'dd', 'ln', 'install', 'touch', 'chmod', 'chown', 'rsync', 'cp', 'curl', 'wget', 'patch', 'split', 'unzip', 'set-content', 'add-content', 'out-file', 'remove-item', 'new-item', 'copy-item', 'move-item', 'del', 'ri'])
const IN_PLACE = { __proto__: null, sort: /^-[a-zA-Z]*o|^--output/, perl: /^-[a-zA-Z]*i/, sed: /^-[a-zA-Z]*i|^--in-place/ } // write with this flag
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash'])

export function parseShell(text, depth = 0) {
  const cmds = []
  let bad = false, argv = [], redirs = [], word = '', has = false, mode = null // mode: the next word is a redirect target ('redir') or noise ('drop')
  const pending = [] // heredoc delimiters waiting for the next newline
  let own = null // the heredoc body of the command being read, filled in by reference when the newline comes
  let herestr = null // <<< word: input of the command, read as code when a shell runs it
  const flush = () => { if (has) { if (mode === 'redir') redirs.push(word); else if (mode === 'here') herestr = word; else if (mode === 'amp') { if (!/^\d*-?$/.test(word)) redirs.push(word) } else if (mode !== 'drop') argv.push(word); mode = null }; word = ''; has = false }
  const end = () => { flush(); if (argv.length || redirs.length) cmds.push({ argv, redirs, ...(herestr === null ? {} : { body: herestr }), ...(own ? { ref: own } : {}) }); own = null; argv = []; redirs = []; mode = null; herestr = null }
  const inner = (t) => { if (depth < 4 && t.trim()) { const r = parseShell(t, depth + 1); cmds.push(...r.cmds); bad ||= r.bad } }
  const close = (i) => { // the matching ) of a $( ): parens in a heredoc body do not count
    let d = 0, here = []
    for (let j = i; j < text.length; j++) {
      if (text[j] === '\n' && here.length) { for (const h of here.splice(0)) { for (;;) { const e = text.indexOf('\n', j + 1); const line = text.slice(j + 1, e < 0 ? text.length : e); j = e < 0 ? text.length : e; if (line.trim() === h || e < 0) break } } continue }
      const m = text[j] === '<' && text.slice(j).match(/^<<-?\s*(['"]?)([\w-]+)\1/)
      if (m && text[j - 1] !== '<') { here.push(m[2]); j += m[0].length - 1; continue }
      if (text[j] === '(') d++; else if (text[j] === ')' && --d === 0) return j
    }
    return -1
  }
  const tick = (i) => text.indexOf('`', i + 1)
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "'") { const j = text.indexOf("'", i + 1); if (j < 0) { bad = true; break } word += text.slice(i + 1, j); has = true; i = j; continue }
    if (c === '"') {
      has = true
      let j = i + 1
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '\\') { word += text[j + 1] ?? ''; j++; continue }
        if (text[j] === '$' && text[j + 1] === '(') { const k = close(j + 1); if (k < 0) { bad = true; break } word += text.slice(j, k + 1); inner(text.slice(j + 2, k)); j = k; continue }
        if (text[j] === '`') { const k = tick(j); if (k < 0) { bad = true; break } word += text.slice(j, k + 1); inner(text.slice(j + 1, k)); j = k; continue }
        word += text[j]
      }
      if (bad || j >= text.length) { bad = true; break }
      i = j; continue
    }
    if (c === '$' && text[i + 1] === '{') { const k = text.indexOf('}', i); if (k > 0) { word += text.slice(i, k + 1); has = true; inner(text.slice(i + 2, k)); i = k; continue } }
    if (c === '\\' && text[i + 1] === '\n') { i++; continue }
    if (c === '\\') { word += text[i + 1] ?? ''; has = true; i++; continue }
    if (c === '$' && text[i + 1] === '(') { const k = close(i + 1); if (k < 0) { bad = true; break } word += text.slice(i, k + 1); has = true; inner(text.slice(i + 2, k)); i = k; continue }
    if (c === '`') { const k = tick(i); if (k < 0) { bad = true; break } word += text.slice(i, k + 1); has = true; inner(text.slice(i + 1, k)); i = k; continue }
    if (c === '#' && !has) { while (i < text.length && text[i] !== '\n') i++; i--; continue }
    if (c === '\n') {
      end()
      for (const { d, own: o } of pending.splice(0)) { // a heredoc body is data: skip to its delimiter line
        let j = i + 1, body = ''
        while (j < text.length) { const e = text.indexOf('\n', j); const line = text.slice(j, e < 0 ? text.length : e); j = e < 0 ? text.length : e + 1; if (line.trim() === d) break; body += `${line}\n` }
        o.body += body // read as code only when a shell runs it
        i = j - 1
      }
      continue
    }
    if (c === '<') {
      flush()
      if (text[i + 1] === '<' && text[i + 2] === '<') { mode = 'here'; i += 2; continue }
      if (text[i + 1] === '<') {
        let j = i + 2
        if (text[j] === '-') j++
        while (text[j] === ' ') j++
        let d = ''
        for (; j < text.length && !/[\s;|&<>)]/.test(text[j]); j++) if (!"'\"\\".includes(text[j])) d += text[j]
        if (d) { own ??= { body: '' }; pending.push({ d, own }) }
        i = j - 1; continue
      }
      mode = 'drop'; continue
    }
    if (c === '>') {
      if (has && /^\d+$/.test(word)) { word = ''; has = false } else flush()
      if (text[i + 1] === '>') i++
      if (text[i + 1] === '&') { mode = 'amp'; i++ } else { if (text[i + 1] === '|') i++; mode = 'redir' }
      continue
    }
    if (c === '&' && text[i + 1] === '>') continue
    if ((c === '{' || c === '}') && has) { word += c; continue } // gh api repos/{owner}/{repo}: a brace inside a word is the word
    if (';|&(){}'.includes(c)) { if (c === '&' || c === '|') { while (text[i + 1] === c) i++ } end(); continue }
    if (/\s/.test(c)) { flush(); continue }
    word += c; has = true
  }
  end()
  return { cmds, bad }
}

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!'])
const LONG_VALUE = new Set(['--signal', '--kill-after', '--user', '--group', '--host', '--prompt', '--chdir', '--close-from', '--role', '--type', '--unset', '--other-user', '--login-class'])
// getopt: in a short cluster the first value-taking letter ends it; the value is the rest of the word, or the next word when nothing follows
const needsValue = (f, opts) => { if (!/^-[A-Za-z]/.test(f)) return false; for (let k = 1; k < f.length; k++) if (opts.includes(f[k])) return k === f.length - 1; return false }
const WRAP_VALUE = { sudo: 'ugCDRThprtU', env: 'uCS' } // one-letter options of a wrapper that take a value
const SETUP_VAR = /^(?:CLAUDE_SETUP_[A-Z_]+|HOME|USERPROFILE)=/ // HOME moves the CLI's default ledger dir just like the CLAUDE_SETUP_* ones
function simple(c) {
  let a = [...c.argv], env = false
  const sets = [] // NAME=value prefixes (#946: GIT_DIR and GIT_WORK_TREE point git at another tree)
  let chdir = null // env -C / sudo -D: the folder the command runs in (#946)
  for (;;) {
    while (a.length && /^[A-Za-z_]\w*=/.test(a[0])) { env ||= SETUP_VAR.test(a[0]); sets.push(a.shift()) }
    const w = a.length ? base(a[0]) : ''
    if (KEYWORDS.has(w)) { a.shift(); continue }
    if (WRAPPERS.has(w)) { a.shift(); while (a.length && (a[0].startsWith('-') || /^[A-Za-z_]\w*=/.test(a[0]))) { env ||= SETUP_VAR.test(a[0]); if (/^[A-Za-z_]\w*=/.test(a[0])) sets.push(a[0]); const f = a.shift(); const k = /^-[A-Za-z]/.test(f) ? [...f.slice(1)].findIndex((ch) => (WRAP_VALUE[w] ?? '').includes(ch)) + 1 : 0; if (k > 0 && f[k] === ({ env: 'C', sudo: 'D' })[w]) chdir = f.slice(k + 1) || a[0]; else if (f === '--chdir') chdir = a[0]; else if (f.startsWith('--chdir=')) chdir = f.slice(8); if (needsValue(f, WRAP_VALUE[w] ?? '') || LONG_VALUE.has(f)) a.shift() } continue }
    if (w === 'timeout' || w === 'nice') { // own flags (some take a value), timeout also its duration
      a.shift()
      while (a.length && a[0].startsWith('-')) { const v = /^-[ksn]$/.test(a[0]) || LONG_VALUE.has(a[0]) || a[0] === '--adjustment'; a.shift(); if (v) a.shift() }
      if (w === 'timeout') a.shift()
      continue
    }
    break
  }
  if (a.length && ['export', 'declare', 'typeset'].includes(base(a[0]))) env ||= a.some((x) => SETUP_VAR.test(x))
  return { a0: a.length ? base(a[0]) : '', args: a.slice(1), redirs: c.redirs, env, sets, chdir, body: c.body ?? c.ref?.body }
}
// Every simple command of the text, also what sits in $( ), backticks and bash -c '...'.
export function simpleCommands(text, depth = 0) {
  const { cmds, bad: unread } = parseShell(text)
  const list = []
  let bad = unread
  for (const c of cmds) {
    const s = simple(c)
    list.push(s)
    const i = s.args.findIndex((a) => /^-[a-zA-Z]*c$/.test(a))
    if (SHELLS.has(s.a0) && s.body && i < 0 && depth < 3) { const r = simpleCommands(s.body, depth + 1); list.push(...r.list); bad ||= r.bad }
    if (s.a0 === 'eval' && depth < 3) { const r = simpleCommands(s.args.join(' '), depth + 1); list.push(...r.list); bad ||= r.bad }
    if (SHELLS.has(s.a0) && i >= 0 && s.args[i + 1] !== undefined && depth < 3) { const r = simpleCommands(s.args[i + 1], depth + 1); list.push(...r.list); bad ||= r.bad }
  }
  return { list, bad }
}

const GUARD_FILE = /\.claude[\\/]claude-setup[\\/](?:rule-guard|team-guard|gate-rounds|task-ledger|card-render)\.mjs$/
const CLI_VERBS = ['status', 'check', 'init', 'direct', 'card', 'picture', 'waive', 'merge', 'post', 'record']
const MERGE_DOOR = /pulls\/[^\s/]*\/(?:ccr\/auto_)?merge|repos\/[^\s/]+\/[^\s/]+\/merges\b|mergePullRequest|enablePullRequestAutoMerge/ // the PR merge, its auto route and the branch merge (POST .../merges)
const flat = (a) => posix.normalize(a.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))) // %-escapes (each on its own), doubled slashes, /./ and /../ read as the route they reach

// gh decided by command position only: a merge goes through the counter. Comments are never read here: a verdict posted through plain gh
// is not counted, so it can never lead to a merge (the comment tool or `post` counts it).
function ghProblem(s, ctx = {}) {
  const w = [] // the subcommand words: flags and the value of -R/--repo dropped
  for (let j = 0; j < s.args.length; j++) { const x = s.args[j]; if (/^(-R|--repo)$/.test(x)) j++; else if (!x.startsWith('-')) w.push(x) }
  const gh = s.a0.toLowerCase() === 'gh'
  const merge = (gh && w[0] === 'pr' && w[1] === 'merge') || ((!gh || w[0] === 'api') && s.args.some((a) => MERGE_DOOR.test(a) || MERGE_DOOR.test(flat(a)))) // gh api, curl and wget reach the same routes
  if (merge && finderProblem(ctx.role)) return finderProblem(ctx.role)
  return merge ? 'gate ledger: a merge goes through the counter (gate.md, Rounds): the merge tool mcp__github__merge_pull_request, or "node ~/.claude/claude-setup/gate-rounds.mjs merge <owner/repo#n> [--squash|--merge|--rebase] [--auto] [--delete-branch]". It refuses a PR without a counted pass.' : null
}

// The literal ledger or guard path only: a word that holds the ledger dir (or .claude/claude-setup/gate, project-files/gate) or an installed
// guard file, as a redirect target or an argument of a writer. Shell tricks around it are a named Limit (gate.md, Rounds).
// The session stamps the guards write in the temp dir: the role (who may post a verdict, hands-off) and the brief lock.
const STAMP = /claude-setup-(?:role|spawnrole|badbrief|model|brief|artifacts|calls)-/ // calls: the cloud call log rule-guard keeps (callLogFile)
// The session transcripts (M53): every origin proof reads them, so a thread never writes one by hand.
const TRANSCRIPT = /\.claude[\\/]projects[\\/](?:.*[\\/])?[^\\/]*\.jsonl$/
// A path compared lexically (security review 2026-11-12, round 2, finding 1): .., ./ and // collapse and backslashes read as slashes, so
// <dir>/x/../ledger.json is the ledger. A NAME= prefix of a word is kept.
const lexical = (p) => posix.normalize(String(p).replace(/\\/g, '/'))
const lexicalWord = (w) => { const m = String(w).match(/^([-\w]*=)?([\s\S]*)$/); return `${m[1] ?? ''}${lexical(m[2])}` }
// What may name the counter file without being the counter (finding 3): plain reads only. find, awk and sed (as a script) can run code or write
// a copy, so they are out; git and sed stay for the checkout's own work, but only in their safe forms below, and no read writes through a redirect.
const READ_ONLY = new Set(['cat', 'grep', 'rg', 'ls', 'head', 'tail', 'wc', 'diff', 'stat', 'file', 'less', 'echo', 'printf', 'test', 'cd'])
const EXEC_ARG = /^(?:-exec(?:dir)?|-ok(?:dir)?|-delete|-fprint\w*|--in-place\S*|--pre(?:-glob)?(?:=.*)?|--output(?:=.*)?|--ext-diff|--textconv|--(?:log|LOG)-file(?:=.*)?|--compile|--open-files-in-pager(?:=.*)?|-O\S*)$/
const GIT_SAFE = new Set(['add', 'commit', 'diff', 'log', 'show', 'status', 'blame', 'ls-files', 'rev-parse', 'checkout', 'restore', 'grep']) // the subcommand must be the first word: no -c, no -C
const SED_FLAGS = /^-(?:[nEr]+i?|i)$/ // no -e, -f, --expression or a backup suffix: the script is the first plain word
const SED_SCRIPT = /^(?:\d+(?:,(?:\d+|\$))?p|s(.)(?:(?!\1)[^\\]|\\.)*\1(?:(?!\1)[^\\]|\\.)*\1[gIpimM0-9]*)$/ // Np, N,Mp or a plain s///flags: no w, e or r command
function readsOnly(s) {
  const c = base(s.a0).toLowerCase()
  if (s.redirs.some((r) => r !== '/dev/null') || s.args.some((a) => EXEC_ARG.test(a))) return false
  if (c === 'git') return GIT_SAFE.has(s.args[0])
  if (c === 'sed') { const plain = s.args.filter((a) => !a.startsWith('-') || a === '-'); return s.args.filter((a) => a.startsWith('-')).every((a) => SED_FLAGS.test(a)) && SED_SCRIPT.test(plain[0] ?? '') }
  if (c === 'less') return !s.args.some((a) => /^-[a-zA-Z]*[oO]/.test(a))
  if (c === 'file') return !s.args.some((a) => /^-[a-zA-Z]*C/.test(a))
  return READ_ONLY.has(c)
}
// `node <script>` whose first non-flag argument is gate-rounds.mjs, with no flag that runs other code first.
const isCounterCall = (s) => s.a0 === 'node' && !s.args.some((a) => /^(-e|-p|--eval|--print|--import|-r|--require|--input-type|--loader|--experimental-loader)/.test(a)) && base(s.args.find((a) => !a.startsWith('-')) ?? '') === 'gate-rounds.mjs'
function bashProblem(cmd, dir, ctx) {
  const { list, bad } = simpleCommands(cmd)
  if (bad && /\bgh\b|gate/.test(cmd)) return 'gate ledger: this command has unbalanced quotes and mentions gh or gate, so it cannot be read; write it plainly (gate.md, Rounds).'
  // Only the ledger itself is protected: the dir, a file directly in it and grants/. Files below gate/<asset>/ (images, PLAN-REVIEW.md) are free (transition rule 6).
  const dirRe = dir ? new RegExp(`^(?:[-\\w]*=)?${lexical(dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/+$/, '')}(?:/(?:grants(?:/.*)?|[^/]*))?$`) : null
  // each word is tested as typed and with its .., ./ and // collapsed (finding 1): <dir>/x/../ledger.json names the ledger
  const named = (w) => !/\s/.test(w) && [w, lexicalWord(w)].some((x) => STAMP.test(x) || dirRe?.test(x) || /^(?:[-\w]*=)?(?:.*\/)?(?:project-files|\.claude\/claude-setup)\/gate(?:\/(?:grants(?:\/.*)?|[^/]*))?$/.test(x) || GUARD_FILE.test(x) || TRANSCRIPT.test(x))
  const msg = 'gate ledger: the round counter is written only by gate-rounds.mjs (gate.md, Rounds), never by hand; the installed guards change only through a claude-setup PR, and a session transcript (~/.claude/projects/**/*.jsonl) is never written by hand (M53).'
  if (list.some((s) => s.env) && list.some((s) => s.a0 === 'node' && s.args.some((a) => base(a) === 'gate-rounds.mjs'))) return 'gate ledger: CLAUDE_SETUP_* variables (the ledger dir, the guard switch) are not set in a call that runs the counter; they would point it at another ledger (gate.md, Rounds).'
  // Finding 1: the counter is run as `node <path>/gate-rounds.mjs <verb>` and nothing else. Any other command that names the file and is
  // not a plain read (a copy, node -e, an import, a symlink) is refused, so the proofs cannot be walked around by renaming the script.
  if (/gate-rounds\.mjs/.test(cmd) && !list.every((s) => isCounterCall(s) || readsOnly(s))) return 'gate ledger: gate-rounds.mjs is run only as "node ~/.claude/claude-setup/gate-rounds.mjs <verb> <asset> ..." (gate.md, Rounds); copying it, importing it or running it through node -e is refused, because the proofs live in this hook and in the CLI. To read the file use the Read or Grep tool.'
  const home = ctx.home ?? (process.env.CLAUDE_SETUP_HOME || homedir())
  let cwd = ctx.cwd ?? process.cwd() // #946: moved by every cd before a command of this call
  for (const s of list) {
    if (/^(cd|pushd)$/.test(s.a0)) cwd = reach(s.args.find((a) => !a.startsWith('-')) ?? '~', cwd, home) // its own redirect is still checked below
    if (setWrite(s, s.chdir ? reach(s.chdir, cwd, home) : cwd, home)) return MIRROR_MSG
    if (/^(gh|curl|wget|http|https|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/i.test(s.a0)) { const r = ghProblem(s, ctx); if (r) return r }
    if (s.redirs.some((r) => !/\s/.test(r) && (named(r) || GUARD_FILE.test(r)))) return msg
    const script = s.a0 === 'node' ? s.args.find((a) => base(a) === 'gate-rounds.mjs') ?? s.args.find((a) => !a.startsWith('-')) : null
    if (script && base(script) === 'gate-rounds.mjs') {
      const at = s.args.indexOf(script)
      const verb = s.args[at + 1]
      if (!CLI_VERBS.includes(verb) || ['status', 'check'].includes(verb)) continue
      // Round 2, finding 4 of the review: only the installed copy is the counter. A file of that name in a checkout or /tmp can be edited, and merge needs no grant.
      if (!GUARD_FILE.test(script)) return `gate ledger: "${verb}" runs only from the installed copy, "node ~/.claude/claude-setup/gate-rounds.mjs ${verb} ..."; a file of that name anywhere else is not the counter (gate.md, Rounds).`
      if (verb === 'merge') { const why = finderProblem(ctx.role) ?? mergeProblem(readLedger(dir, s.args[at + 2])); if (why) return why }      if (list.length !== 1 || /\$\(|`/.test(cmd)) return `gate ledger: "${verb}" runs as the only command of the call, without substitution, so its proof can be read (gate.md, Rounds).`
      const ref = s.args[s.args.indexOf('--ref') + 1]
      if (verb === 'init' && !(Number(s.args[s.args.indexOf('--round') + 1]) >= 1)) return 'gate ledger: init imports the rounds that already ran: --round <n> with n of 1 or more (gate.md, Rounds).'
      if (verb === 'init' && s.args.slice(at).some((a) => /\$|^--head$/.test(a)) && !GATE_ROLE.test(ctx.role ?? '')) return 'gate ledger: init --head names the head a passed round judged, so only a gate role runs it (gate.md, Rounds).'
      const planFile = verb === 'direct' ? bodyOf(verb, s.args.slice(at + 1)) ?? '' : '', plan = verb === 'direct' ? read(grantKey(planFile)) : null // read once: checked and bound by the grant
      if (verb === 'direct' && !/fable/i.test(ctx.model ?? '') && !(!ctx.model && directorProof(plan, ctx.calls ?? [], planFile))) return `gate ledger: only a Fable session records the director, this one runs on ${ctx.model ?? 'an unknown model'}. Ask the coordinator for a Fable thread (docs/TEAMS.md, Models line).${ctx.model ? '' : ' In a cloud thread (no transcript, model unknown) the plan file must be the whole output of a foreground Agent call with model "fable" whose prompt named neither the plan file nor its first line.'}`
      if (['card', 'picture', 'waive'].includes(verb) && !(ref && cardProof(ref, ctx.calls ?? []))) return `gate ledger: "${verb}" needs --ref <cmsg id> of a request_decision card this session posted (it was not found in this session).`
      if (verb === 'waive' && !(ctx.humanAfter?.(ref))) return 'gate ledger: waive needs yskills\' tap on the FIRST option of that card in this session (the card lists the option that frees the gate first); none arrived yet, or he tapped another option.'
      if (verb === 'record' && namedProblem(s.args[at + 2])) return namedProblem(s.args[at + 2])
      let body = null // the content this check read: a record grant carries its digest (finding 2)
      if (verb === 'post' || verb === 'record') {
        body = read(grantKey(s.args[s.args.indexOf('--body-file') + 1] ?? ''))
        const why = authorProblem(body, ctx)
        if (why) return why
      }
      if (verb === 'direct') body = plan // the grant binds the plan the check read
      if (!ctx.dry && GRANTED.includes(verb)) issueGrant(dir, verb, s.args[at + 2], grantRef(verb, s.args, ref), Date.now(), BODIED.includes(verb) ? body : null)
      continue
    }
    const writes = WRITERS.has(s.a0.toLowerCase()) || s.args.some((x) => IN_PLACE[s.a0]?.test(x))
    const toCp = /^(cp|copy-item|rsync)$/i.test(s.a0) && !s.args.some((x) => /^-[a-zA-Z]*t|^--t/.test(x)) // only the destination is written
    if (writes && (toCp ? s.args.slice(-1) : s.args).some(named)) return msg
    // #880 (gate round 3, Director plan): the mirror verb by command position, like the ledger above; the plugin record is setWrite's (#946).
    const a0 = base(s.a0).toLowerCase()
    if (a0 === 'node') {
      const at = s.args.findIndex((a) => !a.startsWith('-'))
      if (at >= 0 && base(s.args[at]) === 'team-guard.mjs' && s.args[at + 1] === 'mirror' && !s.args.slice(0, at).some((a) => /^(-e|-p|--eval|--print)$/.test(a))) return MIRROR_MSG
      if (s.args.some((a) => /^(-e|-p|--eval|--print|--input-type)(=|$)/.test(a)) && s.args.some((a) => a.includes('mirror('))) return MIRROR_MSG
    }
  }
  return null
}
// #880: installed_plugins.json names the root the guards are mirrored from; the mirror verb copies a guard set into ~/.claude/claude-setup.
const MIRROR_MSG = 'rule-guard: the installed guard set (~/.claude/claude-setup) and the plugins dir (~/.claude/plugins: the plugin record installed_plugins.json and every plugin root, setup-guards among them) are written only by plugins-refresh.sh and cloud/setup.sh (team-guard.mjs mirror from the recorded setup-guards root), never by hand (#880, #946); a guard change goes through a claude-setup PR.'

// #946: a write is judged by the path it reaches, not by the words it names. ~ and $HOME expand to the home and a relative word is read
// from the cwd (the hook's, moved by each cd before it in the same call), so a directory as destination, `.` after a cd and a bare file
// name in the plugins dir all count. Guarded: everything in ~/.claude/claude-setup but gate/ (the ledger rules above own it), and the
// whole ~/.claude/plugins (the record, the marketplaces and every plugin root the start mirrors from or runs hooks out of).
const SETUP_TREE = /(?:^|\/)\.claude\/claude-setup(?:\/(?!gate(?:\/|$))[^]*)?$/
const PLUGINS_TREE = /(?:^|\/)\.claude\/plugins(?:\/[^]*)?$/
const trim = (p) => lexical(p).replace(/(?:\/\.)+$/, '').replace(/(.)\/+$/, '$1')
// a symlink on the way (/tmp/l -> ~/.claude/claude-setup) counts: the longest part of the path that exists is read through realpath
const real = (x) => { for (let d = x, rest = ''; d && d !== '/' && d !== '.'; rest = `/${posix.basename(d)}${rest}`, d = posix.dirname(d)) { try { if (existsSync(d)) return realpathSync(d).replace(/\\/g, '/') + rest } catch { return x } } return x }
const inTree = (x) => SETUP_TREE.test(x) || PLUGINS_TREE.test(x)
const SET_FILES = /(?:^|\/)\.claude\/claude-setup(?:\/(?:[^/]+\.(?:mjs|sh|json)|(?:git-hooks|docs|\.claude)(?:\/[^]*)?))?$/
export const guardedPath = (p) => { const x = trim(p); return inTree(x) || inTree(trim(real(x))) }
// ~ and ~/.claude hold the guarded dirs: a copy or move onto them under a name the command does not show is a write into them
const holds = (x, home) => { const h = trim(`${home}/.claude`); return [x, trim(real(x))].some((y) => [h, trim(real(h))].some((c) => y === '/' || `${c}/`.startsWith(`${y}/`))) } // ~/.claude or above
export const reach = (w, cwd, home) => {
  const e = String(w).replace(/^-{0,2}[a-z][\w-]*=/i, '').replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, home).replace(/\\/g, '/')
  return trim(/^(?:\/|[a-z]:\/)/i.test(e) ? e : `${String(cwd).replace(/\\/g, '/')}/${e}`)
}
const DEST_LAST = /^(cp|rsync|mv|install|ln|copy-item|move-item|scp)$/
const SAFE_GIT = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame', 'grep'])
// Whether a command writes into a guarded path, every target reached from cwd.
function setWrite(s, cwd, home) {
  const a0 = base(s.a0).toLowerCase(), at = (w) => reach(w, cwd, home)
  const plain = s.args.filter((a) => !a.startsWith('-'))
  const flagVal = (re) => { const i = s.args.findIndex((a) => re.test(a)); if (i < 0) return null; const m = s.args[i].match(/^--?[\w-]+[=:](.*)$/); return m ? m[1] : s.args[i + 1] ?? null }
  // a long option by any prefix (GNU --target-dir, PowerShell -Dest), the value after = or :
  const opt = (name, dash = '--') => ({ test: (a) => { const k = a.split(/[=:]/)[0].toLowerCase(); return k.length > dash.length && `${dash}${name}`.startsWith(k) } })
  if (s.redirs.some((r) => r !== '/dev/null' && !/^&?\d*$/.test(r) && guardedPath(at(r)))) return true
  // a git checkout in the plugins dir (a marketplace) is written by any git verb but the reads: run there (cwd, -C, GIT_DIR, --git-dir,
  // --work-tree) or naming a guarded path (clone's destination)
  if (a0 === 'git') {
    const sub = s.args.find((a, i) => !a.startsWith('-') && !/^(-C|-c|--git-dir|--work-tree|--namespace|--config-env|--exec-path|--super-prefix|--list-cmds|--attr-source)$/.test(s.args[i - 1] ?? ''))
    // only the places git writes: never a message or a config value (git commit -m '... ~/.claude/claude-setup' passes)
    const TEXT = /^(-m|--message|-F|--file|-c|--author|--date|-S|--trailer|--template)$/
    let run = cwd // each -C from the one before it, as git reads them
    s.args.forEach((a, i) => { if (s.args[i - 1] === '-C') run = reach(a, run, home) })
    const words = s.args.filter((a, i) => !TEXT.test(s.args[i - 1] ?? '') && !/^--(message|author|date|trailer)=/.test(a) && (!a.startsWith('-') || a.includes('=')))
    const where = [...(s.sets ?? []).filter((v) => /^GIT_(DIR|WORK_TREE)=/.test(v)).map((v) => reach(v, run, home)), run, ...words.map((w) => reach(w, run, home))]
    return !SAFE_GIT.has(sub) && where.some((w) => guardedPath(w))
  }
  // tar's mode: a dash cluster, or its first word without a dash (tar xzf, tar cfz); a source named index is no mode
  const mode = (l, long) => s.args.some((a, i) => new RegExp(`^(${i ? '-' : '-?'}[a-zA-Z]*${l}[a-zA-Z]*|${long})$`).test(a))
  if (a0 === 'tar' && mode('x', '--extract|--get')) return guardedPath(at(flagVal(/^(-C|--directory)(=|$)/) ?? '.'))
  if (a0 === 'unzip') return guardedPath(at(flagVal(/^-d$/) ?? '.'))
  // tar -c writes its archive: the word after f's cluster, or the rest of a dash cluster after f (-cfz names z), fail closed on both
  if (a0 === 'tar' && mode('c', '--create')) return s.args.some((a, i) => { const m = a.match(new RegExp(`^(${i ? '-' : '-?'})[a-zA-Z]*f([a-zA-Z]*)$|^--file(?:=(.*))?$`)); return !!m && [m[3] ?? s.args[i + 1], m[1] && m[2]].some((v) => v && guardedPath(at(v))) })
  const writes = WRITERS.has(a0) || a0 === 'scp' || s.args.some((x) => IN_PLACE[a0]?.test(x))
  if (!writes) return false
  // a delete takes nothing over: in ~/.claude/claude-setup it is refused only on the set itself (the dir, a top-level .mjs/.sh/.json,
  // git-hooks/, docs/, .claude/), a scratch folder there stays free; in ~/.claude/plugins a missing hooks.json would turn the guards off
  // a delete of ~ or ~/.claude is refused too, and a glob counts by the folder before its first glob character
  const over = (p) => p === '/' || `${trim(home)}/.claude/`.startsWith(`${p}/`) || holds(p, home) || inTree(p)
  if (/^(rm|unlink|rmdir|remove-item|del|ri)$/.test(a0)) return plain.some((a) => {
    const g = a.search(/[*?[{]/), x = at(g < 0 ? a : a.slice(0, g).replace(/[^/]*$/, '') || '.')
    if (g >= 0 && (/(?:^|[/{,])\.\.(?:[/},]|$)/.test(a.slice(g)) || [at(a)].some((y) => over(y) || SET_FILES.test(y)))) return true // the whole word too: x/*/../.claude
    return [x, trim(real(x))].some((y) => (g >= 0 ? over(y) : over(y) && !SETUP_TREE.test(y)) || PLUGINS_TREE.test(y) || SET_FILES.test(y))
  })
  // every destination option counts, not just the first: --target-directory or -Destination by prefix, a short cluster's t with its
  // value attached (-tDIR, -rtDIR) or next; a cluster stops at a letter that takes a value (-S, install -m -o -g)
  const tvals = s.args.flatMap((a, i) => {
    const nx = s.args[i + 1] ?? null
    if ((/-item$/.test(a0) ? opt('destination', '-') : opt('target-directory')).test(a)) { const m = a.match(/^--?[\w-]+[=:](.*)$/); return [m ? m[1] : nx] }
    const c = /^(cp|mv|ln|install)$/.test(a0) && a.match(/^-[a-fh-lnp-zA-RT-Z]*t(.*)$/)
    return c ? (!c[1] ? [nx] : /^[a-zA-Z]+$/.test(c[1]) ? [c[1], nx] : [c[1]]) : [] // -tr: getopt reads r as the dir; the next word too, fail closed
  }).filter((v) => v !== null)
  if (tvals.some((v) => guardedPath(at(v)))) return true
  const target = tvals[0] ?? null
  // sed and perl: the files, not the script (the first plain word, or the value of -e/-E/--expression/-f)
  // a value letter is sed's e/f, perl's e/E, ending its cluster or with the script attached; an i before it takes the rest as a suffix
  // only no-value switches may come before it (perl -I/-M/-x and sed -l take the rest of the word)
  const VAL = a0 === 'sed' ? /^(?:-[nrEsuz]*[ef]|--expression|--file)(=?)/ : /^-[acnpstTuUvwWXS0-9l]*[eE]/, SCRIPT = { test: (x) => { const m = x.match(VAL); return !!m && m[0] === x } }
  const files = /^(sed|perl)$/.test(a0) ? s.args.filter((x, i) => !x.startsWith('-') && !SCRIPT.test(s.args[i - 1] ?? '')).slice(s.args.some((x) => VAL.test(x)) ? 0 : 1) : s.args
  if (!DEST_LAST.test(a0) || (target === null && plain.length < 2)) return files.some((a) => guardedPath(at(a)))
  const dest = target ?? plain[plain.length - 1], srcs = target === null ? plain.slice(0, -1) : plain.filter((a) => a !== target)
  // user@host:path writes on another machine; this one by name (localhost, 127.x) is its path from home
  const hp = /^(scp|rsync)$/.test(a0) && dest.match(/^([^/:]{2,}):(.*)$/), remote = !!hp && !/^(?:[^@/]*@)?(?:localhost|127\.[\d.]+|0\.0\.0\.0)$/i.test(hp[1])
  const d = at(hp && !remote ? (/^[/~]/.test(hp[2]) ? hp[2] : `~/${hp[2]}`) : dest)
  if (!remote && (guardedPath(d) || srcs.some((x) => { const j = `${d}/${base(x.replace(/\/+$/, ''))}`; return guardedPath(j) || holds(trim(j), home) }))) return true
  // a move empties its source and a link points into its source: either one on a guarded path (or on ~, ~/.claude) is refused
  if ((/^(mv|move-item|ln)$/.test(a0) || (a0 === 'rsync' && s.args.includes('--remove-source-files'))) && srcs.some((x) => guardedPath(at(x)) || holds(at(x), home))) return true
  // a folder's contents into ~ or ~/.claude lands in the guarded dirs under names the command never shows
  // contents: x/., rsync's x/, cp -T
  return !remote && holds(d, home) && (s.args.some((x) => /^(-[a-zA-Z]*T[a-zA-Z]*|--no-target-directory)$/.test(x)) || srcs.some((x) => /(?:^|\/)\.$/.test(x) || (a0 === 'rsync' && /\/$/.test(x))))
}

// #785: a Researcher finds, it does not build or merge (docs/TEAMS.md, Sizes row S). It is refused on every merge route, with or without a
// counted pass, and the refusal names the next step.
export const FINDER_ROLE = /^researcher$/i
export const finderProblem = (role) => FINDER_ROLE.test(role ?? '') ? `gate ledger: a ${String(role).slice(0, 30)} finds and reports, it does not merge. Send the fix to the coordinator (message_coordinator): it starts a \`Programmer · fix <what>\` thread at size S (docs/TEAMS.md, Sizes row S).` : null

const POSTS = /^mcp__github__(add_issue_comment|pull_request_review_write|update_pull_request|add_reply_to_pull_request_comment|add_comment_to_pending_review)$/
const MERGES = /^mcp__github__(merge_pull_request|enable_pr_auto_merge)$/
const assetOf = (input) => {
  const pr = Number(input.pullNumber ?? input.issue_number ?? input.pull_number)
  return input.owner && input.repo && Number.isInteger(pr) && pr > 0 ? `${String(input.owner).toLowerCase()}/${String(input.repo).toLowerCase()}#${pr}` : null
}

// PreToolUse. ctx: { dir, model, calls (the session's tool calls), humanAfter(ref), dry }. Returns a reason or null. dry: check only; the
// hook runs it first and commits (dry false) only when no other guard refused, so a refused post is never counted.
// A Write or Edit target that is the ledger: a file directly in the ledger dir (or the project-files/gate folder) or under grants/.
// The path is read lexically first (finding 1): <dir>/x/../ledger.json, <dir>/./l.json and <dir>//l.json are the ledger, not a file below x/.
const ledgerFile = (file, dir) => {
  const f = lexical(file)
  return [dir, '/mnt/project-files/gate'].some((d) => {
    const root = `${lexical(d).replace(/\/+$/, '')}/`
    const rel = f.startsWith(root) ? f.slice(root.length) : f.includes('project-files/gate/') ? f.split('project-files/gate/').pop() : null
    return rel !== null && (!rel.includes('/') || rel.startsWith('grants/'))
  })
}
export function gateStep(tool, input = {}, ctx = {}) {
  const dir = ctx.dir ?? ledgerDir()
  const file = String(input.file_path ?? ''), edits = /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)
  if (edits && STAMP.test(file)) return 'gate ledger: the role stamp and the brief lock of a session are written only by the hooks (security review 2026-11-12), never by hand.'
  const target = file || String(input.notebook_path ?? '')
  if (edits && TRANSCRIPT.test(lexical(target))) return 'gate ledger: a session transcript (~/.claude/projects/**/*.jsonl) is never written by hand: the origin proofs of the role lock, waive and approve read it (M53, plan section 7).'
  if (edits && ledgerFile(file, dir)) return 'gate ledger: the round counter is written only by gate-rounds.mjs (gate.md, Rounds), never by hand; a verdict the hook missed is counted by its gate role with "gate-rounds.mjs record <name> --body-file <f>" (a PR: "gate-rounds.mjs post <owner/repo#n> --body-file <f>").'
  if (edits && /\.claude[\\/]claude-setup[\\/](gate-rounds|task-ledger|card-render|rule-guard|team-guard)\.mjs$/.test(file)) return 'gate ledger: the installed guards are changed only through claude-setup (a PR), never in place.'
  if (edits && target && guardedPath(reach(target, ctx.cwd ?? process.cwd(), ctx.home ?? (process.env.CLAUDE_SETUP_HOME || homedir())))) return MIRROR_MSG
  if (tool === 'Bash' || tool === 'PowerShell') return bashProblem(String(input.command ?? ''), dir, ctx)
  if (tool === 'mcp__github__create_pull_request') {
    const text = `${input.title ?? ''}\n${input.body ?? ''}`
    return namesLook(text) && !pictureOk(text) ? `gate check: this PR names a hub, start screen, main menu or art/visual style but its body has no ${PICTURE_ASK}. A new one is shown to yskills as pictures with references from current games BEFORE the build; for work on an existing one write the "none, because" line.` : null
  }
  const asset = assetOf(input)
  if (!asset) return null
  if (MERGES.test(tool)) return finderProblem(ctx.role) ?? mergeProblem(readLedger(dir, asset))
  if (!POSTS.test(tool)) return null
  const text = input.body ?? input.comment ?? ''
  const head = parseHeadline(text)
  if (!head) return null
  return authorProblem(text, ctx) ?? verdictProblem(dir, asset, head, ctx.dry, text, ctx.env ?? process.env)
}

// ---- CLI
// After a verdict is counted: if the next round may not run, say so now, before any work on it (#598).
const nextNote = (dir, asset) => { const l = readLedger(dir, asset); const why = roundProblem(l, lastRound(l) + 1); return why ? ` Next: ${why}` : '' }
const USAGE = `usage: gate-rounds.mjs <cmd> <asset> [...]   asset = owner/repo#pr or a name
  status                      print the ledger
  check <round>               exit 2 with the reason if that round may not run
  init --round <n> [--head <sha>]   import the rounds that ran before the ledger existed (once), or the head of the last passed round
  direct --plan <file>        record the Fable director (the hook allows it only from a Fable session)
  card --ref <cmsg id>        record the card to yskills (the hook checks this session posted it)
  picture --ref <cmsg id>     record the picture card for a new hub, start screen or style
  waive --ref <cmsg id>       yskills answered the card: a below-threshold version may merge
  merge [--squash|--merge|--rebase] [--auto] [--delete-branch]   merge owner/repo#n if its last round passed (runs gh)
  post --body-file <f>        count the verdict headline at the top of <f>, then post it with gh
  record --body-file <f>      count the verdict headline at the top of <f> for a named asset (no PR, no gh): a video, an image set`
const flag = (args, name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] }

export function cli(argv, env = process.env) {
  const [cmd, asset, ...rest] = argv
  if (!cmd || !asset) return { code: 1, text: USAGE }
  const dir = ledgerDir(env)
  let l
  try { l = readLedger(dir, asset) } catch (e) { return { code: 2, text: `the ledger of ${asset} is unreadable (${e.message}); not reset, ask the coordinator` } }
  const save = (n) => { writeLedger(dir, n); return { code: 0, text: JSON.stringify(n) } }
  const fail = (t) => ({ code: 2, text: t })
  if (cmd === 'status') return { code: 0, text: JSON.stringify(l, null, 2) }
  if (cmd === 'check') return roundProblem(l, Number(rest[0])) ? fail(roundProblem(l, Number(rest[0]))) : { code: 0, text: 'ok' }
  const bodyText = BODIED.includes(cmd) ? read(bodyOf(cmd, rest) ?? '') : null // read once: this text is hashed for the grant and then counted
  if (GRANTED.includes(cmd)) {
    if (!takeGrant(dir, cmd, asset, grantRef(cmd, rest, flag(rest, '--ref')), Date.now(), bodyText)) return fail(`${cmd}: refused: the hook (global/rule-guard.mjs) checks the proof for this verb and leaves a short grant; none was found for this call (a record or post body that changed after the hook read it counts as none). Run it as "node ~/.claude/claude-setup/gate-rounds.mjs ${cmd} <asset> ..." in a session where the hook is on (gate.md, Rounds).`)
  }
  if (cmd === 'init') {
    const n = Number(flag(rest, '--round')), sha = flag(rest, '--head'), good = l.rounds.findLast((r) => r.pass)
    if (rest.includes('--head')) {
      if (good?.n !== n || good.head || !/^[0-9a-f]{40}$/.test(sha ?? '')) return fail('init --head: once, for the last passed round, with its --round <n> and the full sha')
      const why = importProblem(asset, sha, good.at, env)
      return why ? fail(`init --head: ${why}`) : save({ ...l, rounds: l.rounds.map((r) => (r === good ? { ...r, head: sha } : r)) })
    }
    if (l.rounds.length || !(n >= 1)) return fail('init: only for an asset without a ledger, with --round <n> (1 or more: the rounds that already ran)')
    return save({ ...l, rounds: Array.from({ length: n }, (_, i) => ({ n: i + 1, score: null, pass: false, at: 'imported' })) })
  }
  if (cmd === 'direct') {
    if (trailingFails(l) < FREE_ROUNDS) return fail(`direct: a director comes after ${FREE_ROUNDS} failed rounds in a row, the ledger holds ${trailingFails(l)}`)
    if (bodyText.trim().length < 200) return fail('direct: --plan <file> with the Fable plan (goal, constraints, what changes, done-test) is required')
    return save({ ...l, director: { model: DIRECTOR, plan: flag(rest, '--plan'), round: lastRound(l), at: new Date().toISOString() } })
  }
  if (cmd === 'record') {
    if (namedProblem(asset)) return fail(namedProblem(asset))
    const head = parseHeadline(bodyText)
    if (!head) return fail('record: --body-file <f> must start with the verdict headline, ' + HEADLINE_FIRST)
    const bad = verdictProblem(dir, asset, head, false, bodyText, env)
    return bad ? fail(bad) : { code: 0, text: `recorded: ${asset} stands at round ${lastRound(readLedger(dir, asset))}${nextNote(dir, asset)}` }
  }
  if (cmd === 'merge' || cmd === 'post') {
    const m = String(asset).match(PR_REF)
    if (!m) return fail(`${cmd}: the asset must be owner/repo#n`)
    try {
      if (cmd === 'merge') {
        const why = mergeProblem(l)
        if (why) return fail(why)
        const kinds = ['--squash', '--merge', '--rebase']
        const flags = rest
        if (flags.some((f) => ![...kinds, '--auto', '--delete-branch'].includes(f)) || flags.filter((f) => kinds.includes(f)).length > 1) return fail('merge: only one of --squash --merge --rebase, plus --auto and --delete-branch')
        const kind = flags.find((f) => kinds.includes(f)) ?? '--squash', cloud = !!(env.CCR_AGENT_PROXY_ENABLED || env.CLAUDE_CODE_REMOTE_SESSION_ID), repo = `repos/${m[1]}/pulls/${m[2]}`
        // #466: in the cloud gh's pr commands (GraphQL) get a 403, so REST; auto-merge has a REST route only at the cloud proxy, elsewhere gh pr merge stays.
        if (flags.includes('--auto')) { // in the cloud the route deletes no branch; outside it gh pr merge gets --delete-branch as asked
          execFileSync('gh', cloud ? ['api', '-X', 'PUT', `${repo}/ccr/auto_merge`, '-f', `merge_method=${kind.slice(2)}`] : ['pr', 'merge', m[2], '-R', m[1], kind, ...flags.filter((f) => f !== kind)], { stdio: 'inherit', env })
          return { code: 0, text: 'auto-merge enabled' }
        }
        let head = []
        if (flags.includes('--delete-branch')) try { head = execFileSync('gh', ['api', repo, '--jq', '[.head.repo.full_name, .head.ref] | @tsv'], { env, encoding: 'utf8' }).trim().split('\t') } catch { head = null }
        execFileSync('gh', ['api', '-X', 'PUT', `${repo}/merge`, '-f', `merge_method=${kind.slice(2)}`], { stdio: 'inherit', env })
        if (!head) return { code: 0, text: 'merged (the branch was not deleted: its head could not be read)' }
        // Only the PR's own branch (a fork's branch of the same name is not this repo's), and a failed delete leaves a merged PR merged.
        if (head[1] && head[0]?.toLowerCase() === m[1].toLowerCase()) try { execFileSync('gh', ['api', '-X', 'DELETE', `repos/${m[1]}/git/refs/heads/${head[1].split('/').map(encodeURIComponent).join('/')}`], { stdio: 'inherit', env }) } catch { return { code: 0, text: 'merged (the branch was not deleted)' } }
        return { code: 0, text: 'merged' }
      }
      const head = parseHeadline(bodyText)
      if (!head) return fail('post: --body-file <f> must start with the verdict headline, ' + HEADLINE_FIRST)
      const count = (dry) => verdictProblem(dir, asset, head, dry, bodyText, env, 20000)
      const bad = count(true)
      if (bad) return fail(bad)
      execFileSync('gh', ['api', '-X', 'POST', `repos/${m[1]}/issues/${m[2]}/comments`, '-f', `body=${bodyText}`], { stdio: 'inherit', env })
      let late
      try { late = count(false) } catch (e) { late = e.message }
      if (late) return fail(`post: the comment is on the PR but the round is NOT counted: ${late}`)
      return { code: 0, text: `posted${nextNote(dir, asset)}` }
    } catch (e) { return fail(`${cmd}: gh failed (${String(e.message).slice(0, 120)})`) }
  }
  const ref = flag(rest, '--ref')
  if (!ref || !cmsg.test(ref)) return fail(`${cmd}: --ref <cmsg id> is required`)
  const at = new Date().toISOString()
  if ([l.card?.ref, l.picture?.ref].includes(ref) && cmd !== 'waive') return fail(`${cmd}: ${ref} is already recorded as another card of this asset; one card, one purpose`)
  if (cmd === 'card') return save({ ...l, card: { ref, round: lastRound(l), at } })
  if (cmd === 'picture') return save({ ...l, picture: { ref, at } })
  if (cmd === 'waive' && ref !== l.card?.ref) return fail('waive: --ref must be the card recorded with `card` for this asset (yskills answered that one)')
  if (cmd === 'waive') return save({ ...l, waived: { ref, at } })
  return { code: 1, text: USAGE }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const { code, text } = cli(process.argv.slice(2))
  ;(code ? process.stderr : process.stdout).write(`${text}\n`)
  process.exitCode = code
}

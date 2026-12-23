#!/usr/bin/env node
// Hard gate round counter; the one home of the rule is operator/gate.md (Rounds). #1013: a PR's rounds are read from the PR's own comments,
// the ones `post` wrote, so any session on any machine counts the same. An asset without a PR keeps a JSON file in the project's shared
// folder. This file is the CLI threads use; rule-guard calls gateStep (PreToolUse, no network) and gateBrief (UserPromptSubmit), and the
// hook step `seen` notes what reviewer agents report.
//   rounds 1-3: judged at 4.5 (4.8 when important)   rounds 4-6: only after a re-plan   round 7+: only with a card to yskills
// Fail closed: a gate-shaped call whose check throws is refused, no answer from GitHub is no merge. CLAUDE_SETUP_RULE_GUARD=off turns the hook (not the CLI) off.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import * as rules from './rule-guard.mjs' // a namespace, so an older rule-guard without a name still loads and the CLI refuses with a reason

export const SINCE = '2026-12-23T16:00:00Z' // #1013: verdicts from before the counter read comments are not read, so they use up no round
export const THRESHOLD = 4.5
export const IMPORTANT_THRESHOLD = 4.8
export const FREE_ROUNDS = 3 // rounds 1-3 need nothing
export const DIRECTED_ROUNDS = 6 // rounds 4-6 need a re-plan; 7+ need a card
export const CARD_ROUNDS = 3 // a card to yskills opens three more rounds
const CLI = 'node ~/.claude/claude-setup/gate-rounds.mjs'

const read = (f) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
export const threshold = (important) => (important ? IMPORTANT_THRESHOLD : THRESHOLD)

export function ledgerDir(env = process.env) {
  if (env.CLAUDE_SETUP_GATE_DIR) return env.CLAUDE_SETUP_GATE_DIR
  return existsSync('/mnt/project-files') ? '/mnt/project-files/gate' : join(env.CLAUDE_SETUP_HOME || homedir(), '.claude', 'claude-setup', 'gate')
}
const fileOf = (dir, asset) => join(dir, `${String(asset).toLowerCase().replace(/[^\w.-]+/g, '_')}.json`)
const blank = (asset) => ({ asset, rounds: [], important: false, passed: false, director: null, card: null })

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

// ---- who sent a transcript row (M53): the text says who wrote it, the origin says who delivered it. One definition each; rule-guard uses these.
// A thread can schedule its own prompt (a cron or wakeup: turnOrigin scheduled, wakeupSource; send_later: a task notification without the
// projects-relay subkind). None of them is a person or the coordinator, and nothing a thread can schedule or type carries that origin.
export const selfScheduled = (r) => r?.turnOrigin === 'scheduled' || r?.turnOrigin === 'task_notification' || !!r?.wakeupSource
  || (r?.origin?.kind === 'task-notification' && r.origin.subkind !== 'projects-relay')
export const fromProjects = (r) => {
  const o = r?.type === 'attachment' ? r.attachment?.origin : r?.origin
  return o?.kind === 'task-notification' && o?.subkind === 'projects-relay' && !selfScheduled(r)
}
// yskills' "stop", "stopp", "pause", "halt" (the stop note of the prompt hook, and no answer to a card).
export const STOP_WORD = /^\W*(stop+|stopp+|pause|halt)\W*$/i

// A named asset is plain word characters: no slash, space or #, so it cannot spell a PR.
export const namedProblem = (asset) => /^[\w.-]+$/.test(String(asset)) && !/_\d+$/.test(String(asset)) ? null : 'record: only a plain named asset (letters, digits, - . _; not ending in _<number>, no owner/repo#n); a PR verdict goes through "post" (gate.md, Rounds)'

// ---- a verdict's opening. "Gate 4.2/5 (L, round 3) [important]", "Gate 5/5 (S, round 1)" or "Gate fail, round 2"; "the gate flagged ... round 1" is talk.
// The headline is the first non-empty line, or the one after a single "Judged head" / "Head judged" sha line (gate.md, Rounds).
const SHA_LINE = /^[\s*_#>-]*(?:judged\s+head|head\s+judged)\b/i
const filled = (t) => String(t).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
export const leadLine = (t) => { const ls = filled(t); return (SHA_LINE.test(ls[0] ?? '') && ls.length > 1 ? ls[1] : ls[0]) ?? '' }
const HEADLINE_FIRST = 'headline first: "Gate <score>/5 (<size>)" is the first line of the report, or the line right after one "Judged head <sha>" line; move it up'
export const GATE_ROLE = /^(tester|reviewer|security|legal|playtester|hook checker|critic|story editor|evaluator)$/i // rule-guard's GATE_ROLES (a test keeps them equal); the exact Roster name, never a prefix
export const REVIEWER = /^(code-reviewer|evaluator|security-reviewer|typescript-reviewer|vue-reviewer|database-reviewer|design-critic|legal-reviewer|red-team)$/ // also in hooks.json and install.mjs (a test keeps them equal)
const HEADLINE = /^[\s*_#-]*Gate\s+(?:(\d(?:[.,]\d+)?)\s*\/\s*5|(fail(?:ed)?)|(pass(?:ed)?))\b(?:[^\n]*?\b(?:round|runde)\s+(\d+))?/i
// A verdict opens the post (never a quoted older one); without a round it is the next one (round null), "Gate pass" without a number is a 5 with text null.
export function parseHeadline(text) {
  const line = leadLine(text)
  const m = line.match(HEADLINE)
  if (!m) return null
  const score = m[1] !== undefined ? Number(m[1].replace(',', '.')) : m[3] ? 5 : null
  return { round: m[4] === undefined ? null : Number(m[4]), score, text: m[1] ?? null, important: /\b(important|risky|wichtig)\b/i.test(line) }
}
const exact = (text) => /^\d[.,]\d\d$/.test(text ?? '')
const scoreProblem = (head, bar) => head.score > 5 ? `gate round counter: a score is out of 5, "${head.text}" is not a verdict`
  : head.text && head.score < 5 && head.score >= bar && !exact(head.text) ? `gate round counter: a pass below 5 is written as the exact mean with two decimals, never rounded (4.46 is a fail, 4.50 a pass); "${head.text}" is refused (gate.md, Scored gates).` : null

const lastPass = (l) => !!l.rounds.at(-1)?.pass
// The first round of the passing run that ends the ledger: polish rounds count from there, not from an older pass.
const firstPass = (l) => { let n = null; for (const r of [...l.rounds].reverse()) { if (!r.pass) break; n = r.n } return n }
export const POLISH_ROUNDS = 2 // after a PASS at most 2 more rounds toward 5/5 (gate.md, Scored gates)

// What the next round of an asset waits for: 'replan', 'card' or null. A round right after a passing round needs neither (a mergeable
// version exists), for 2 rounds; a round after a fall-back below the threshold is a normal round again.
function due(l, round = lastRound(l) + 1) {
  if (lastPass(l) && round <= (firstPass(l) ?? 0) + POLISH_ROUNDS) return null
  if (round > FREE_ROUNDS && round <= DIRECTED_ROUNDS && !l.director) return 'replan'
  return round > DIRECTED_ROUNDS && !(l.card && round <= l.card.round + CARD_ROUNDS) ? 'card' : null
}
// null = the round may happen; else the reason.
export function roundProblem(l, round) {
  const last = lastRound(l)
  if (!Number.isInteger(round) || round < 1) return `round "${round}" is not a number`
  if (round > last + 1) return `round ${round} skips ahead: ${l.asset} stands at round ${last}. Rounds count up by one per asset and never start over (gate.md, Rounds).`
  if (round < last) return `round ${round} is behind the count (${l.asset} stands at round ${last}): the count belongs to the asset, never restarts (gate.md, Rounds).`
  const need = due(l, round)
  if (need === 'replan') return `round ${round} of ${l.asset} needs a new plan: rounds 1 to ${FREE_ROUNDS} are done without a pass. Ask the asset's Director thread (or the coordinator for one Fable thread when none exists); it runs "${CLI} replan ${l.asset} --plan <file>" (on Fable, or on Opus with --why "<reason>"). Rounds 4 to 6 follow its plan (gate.md, Rounds).`
  if (need === 'card') return `round ${round} of ${l.asset} needs a card to yskills: ${round - 1} rounds ran without a pass. Post ONE request_decision (what it does, why it fails, 2-3 ideas, one recommended), then "${CLI} card ${l.asset} --ref <the card's cmsg id>" (gate.md, Rounds).`
  return null
}

// `no` marks a round that is never a pass, whatever its number says (a changed or typed verdict).
export function recordRound(l, { round, score, important, no = false, ...more }, at = new Date().toISOString()) {
  const imp = l.important || !!important
  const pass = !no && score !== null && (score >= 5 || score >= threshold(imp))
  const rounds = [...l.rounds.filter((r) => r.n !== round), { n: round, score, pass, at, ...more }]
  return { ...l, important: imp, rounds, passed: rounds.some((r) => r.pass) }
}

export function mergeProblem(l) {
  if (!l.rounds.length) return `${l.asset}: no verdict is counted on this PR${l.typed ? ' (a pass typed by hand is not read)' : ''}. Post it with "${CLI} post ${l.asset} --body-file <f>" first; a merge cannot be taken back (gate.md, Rounds).`
  if (lastPass(l)) return null
  const r = l.rounds.at(-1)
  return `${l.asset}: the last gate round (${r.n}) ${r.why ?? `scored ${r.score ?? 'no score'}, under ${threshold(l.important)}`}: no merge below the threshold, no exception. Fix it and have it judged again (round ${r.n + 1})${l.typed ? `; a pass typed by hand is not read, post it with "${CLI} post"` : ''}. Only yskills merges it anyway, on GitHub.`
}

// ---- the PR's comments (#1013). `post`, `replan` and `card` sign what they write with a sum over the PR and the opening lines. It is no secret: it
// tells what the counter wrote from what was typed or changed by hand, and one PR from another.
export const sumOf = (ref, text) => createHash('sha256').update(`${ref}\n${text}`).digest('hex').slice(0, 12)
const signed = (ref, text) => `${text}, sum ${sumOf(ref, text)}`
const JUDGED = /^Judged head ([0-9a-f]{40}) into (\S+), by (.+?) in session[_ ](\w+), sum [0-9a-f]{12}$/
const REPLAN = /^Re-plan after round (\d+), on (.+?) in session[_ ]\w+(?:, because .+)?, sum [0-9a-f]{12}$/
const CARD = /^Card (cmsg_\w+) after round (\d+), in session[_ ]\w+, sum [0-9a-f]{12}$/
const fits = (ref, text) => { const m = text.match(/^([^]*), sum ([0-9a-f]{12})$/); return !!m && sumOf(ref, m[1]) === m[2] }

// The same ledger object readLedger gives, built from the PR's comments. `writes(user)` says whether an account may write to the repo.
export function prLedger(ref, comments, writes) {
  let l = { ...blank(ref), typed: 0 }
  const cards = new Set(), posted = new Set()
  for (const c of [...comments].sort((a, b) => a.id - b.id)) {
    const lines = filled(c.body), head = parseHeadline(c.body), last = lastRound(l), opens = /^(?:Re-plan|Card) /.test(lines[0] ?? '')
    if (!(head || opens) || !(Date.parse(c.created_at) >= Date.parse(SINCE)) || !writes(c.user)) continue
    if (opens) { // counted where it was due; a copy or a typed one opens nothing
      const replan = lines[0].match(REPLAN), card = lines[0].match(CARD)
      if (!(replan || card) || !fits(ref, lines[0]) || due(l) !== (replan ? 'replan' : 'card') || Number(replan ? replan[1] : card[2]) !== last) continue
      if (replan) l.director = { model: replan[2], round: last, at: c.created_at }
      else if (!cards.has(card[1])) { cards.add(card[1]); l.card = { ref: card[1], round: last, at: c.created_at } }
      continue
    }
    const second = /^Judged head\b.*\bsum\b/i.test(lines[1] ?? ''), m = lines[1]?.match(JUDGED), numberless = head.score === 5 && head.text === null
    if (second && !(m && fits(ref, `${lines[0]}\n${lines[1]}`))) { l = recordRound(l, { ...head, round: last + 1, no: true, why: 'was changed after it was posted, or copied from another PR' }, c.created_at); continue }
    if (!second) { // typed by hand: a fail counts, a pass is not read
      if (head.score !== null && head.score >= threshold(l.important || head.important)) l.typed++
      else l = recordRound(l, { ...head, round: last + 1, no: true }, c.created_at)
      continue
    }
    const no = numberless || !!scoreProblem(head, threshold(l.important || head.important)), copy = posted.has(lines[1])
    posted.add(lines[1])
    if (!(head.round > last)) { // a copy of an older verdict is not read; a second reviewer's fail posted at the same moment is no copy
      if (!copy && !(head.score >= threshold(l.important || head.important))) l = recordRound(l, { ...head, round: last + 1, no: true }, c.created_at)
      continue
    }
    l = recordRound(l, { round: head.round, score: head.score, important: head.important, no, head: m[1], base: m[2], by: m[3], session: m[4], ...(no ? { why: 'has no exact score' } : {}) }, c.created_at)
  }
  return { ...l, cards: [...cards] }
}

// What a PR changes, file by file, without the line numbers: a merge of main moves lines, not the change. null = cannot be told (a cut list, an unknown commit).
// A changed file mode shows nowhere in GitHub's answer, so it is not seen.
const FILES_CUT = 300 // compare names no more files than this
function changeOf(files, exact) {
  if (!files || files.length >= FILES_CUT) return null
  return files.map((f) => {
    const lines = f.patch?.split('\n').map((l) => l.replace(/^@@ [^@]* @@/, '@@')) ?? [], edits = lines.filter((l) => /^[+-]/.test(l))
    let body = f.patch !== undefined && edits.length === f.changes ? lines : null // no patch, or a cut one: the file itself (its blob)
    const list = body && /(?:^|\/)features\.json$/.test(f.filename)
    if (list) {
      body = withoutPasses(edits)
      if (!body.length && f.status === 'modified') return null
    }
    return JSON.stringify([f.filename, f.previous_filename ?? '', f.status, (exact && !list ? null : body) ?? `blob ${f.sha}`])
  }).filter(Boolean).sort().join('\n')
}
// The gate writes `passes` after a pass (gate.md), so its value is no change: two lines that differ only there drop out, every other line loses the value.
function withoutPasses(edits) {
  const flat = (l) => l.replace(/("passes"\s*:\s*)(?:true|false)/g, '$1_'), rest = edits.map(flat)
  for (const out of edits.filter((l) => l[0] === '-' && l.includes('"passes"')).map(flat)) {
    const put = rest.indexOf(`+${out.slice(1)}`)
    if (put >= 0) { rest.splice(put, 1); rest.splice(rest.indexOf(out), 1) }
  }
  return rest
}
// The files that decide whether a PR may merge: a PR that touches them is important (gate.md, Rounds).
const THE_CHECK = /^(?:(?:global|cloud|\.github\/workflows)\/|(?:install\.mjs|scripts\/gate-status\.mjs|config\/ruleset-main\.json)$)/

const GH = (env) => (args, input) => execFileSync('gh', ['api', ...args], { env, input: input ?? '', encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60_000, stdio: ['pipe', 'pipe', 'pipe'] })
const ghText = (e) => (String(e?.stderr || e?.message || e).trim().split('\n').at(-1) ?? '').slice(0, 200)
// One PR as GitHub answers it. Every read that fails throws, so no caller takes silence for an answer; only a 404 is one.
function pullRequest(gh, repo, n) {
  const ref = `${repo}#${n}`
  const get = (path) => JSON.parse(gh([`repos/${repo}/${path}`]))
  const known = (path) => { try { return get(path) } catch (e) { if (/HTTP 404/.test(`${e?.stderr ?? ''}${e?.message ?? ''}`)) return null; throw e } }
  const pages = (path, want, what) => { // gh --paginate can stop early without an error, so the pages are counted
    const all = []
    for (let page = 1; ; page++) { const rows = get(`${path}?per_page=100&page=${page}`); all.push(...rows); if (rows.length < 100) break }
    if (all.length < want) throw new Error(`only ${all.length} of ${want} ${what} could be read`)
    return all
  }
  const memo = (fn) => { const seen = new Map(); return (k) => { if (!seen.has(k)) seen.set(k, fn(k)); return seen.get(k) } }
  const pr = get(`pulls/${n}`)
  const mayWrite = memo((login) => /^(admin|maintain|write)$/.test(known(`collaborators/${encodeURIComponent(login)}/permission`)?.permission ?? ''))
  const base = pr.base.ref.split('/').map(encodeURIComponent).join('/')
  const touches = (f) => THE_CHECK.test(f.filename) || THE_CHECK.test(f.previous_filename ?? '')
  const at = memo((sha) => known(`compare/${base}...${sha}?per_page=1`))
  return {
    ref, repo, n, pr, send: (method, path, body) => gh(['-X', method, `repos/${repo}/${path}`, ...(body ? ['--input', '-'] : [])], body && JSON.stringify(body)),
    ledger: () => prLedger(ref, pages(`issues/${n}/comments`, pr.comments, 'comments'), (user) => !!user?.login && user.type !== 'Bot' && mayWrite(user.login)),
    commits: memo(() => { if (pr.commits > 250) throw Object.assign(new Error(`${ref} has ${pr.commits} commits and GitHub lists only 250: split it, or squash it on a new branch`), { own: true }); return pages(`pulls/${n}/commits`, pr.commits, 'commits') }),
    touchesCheck: memo(() => pr.changed_files > 3000 || pages(`pulls/${n}/files`, pr.changed_files, 'files').some(touches)), // GitHub lists no more than 3000
    // The verdict still fits: judged into the same base, and on this head or on a commit with the same change. While both grew from the same commit of the
    // base, each file must be the same; after a merge of the base the change is compared, not the files.
    fitsHead: (r) => {
      if (r.base !== pr.base.ref) return false
      if (r.head === pr.head.sha) return true
      const was = at(r.head), is = at(pr.head.sha), exact = !!is?.merge_base_commit && is.merge_base_commit.sha === was?.merge_base_commit?.sha
      const now = changeOf(is?.files, exact)
      return now !== null && now === changeOf(was?.files, exact)
    },
  }
}
// Where a PR stands: { l, short, why }; why is null when its newest verdict is a pass that fits the head.
function standing(hub) {
  const l = hub.ledger(), r = l.rounds.at(-1), why = mergeProblem(l)
  if (!r) return { l, short: 'no verdict on this head', why }
  if (why) return { l, short: 'no pass on this head', why }
  if (r.score < IMPORTANT_THRESHOLD && hub.touchesCheck()) return { l, short: 'no pass on this head', why: `${l.asset}: this PR changes the check itself, or more files than GitHub lists, so it needs ${IMPORTANT_THRESHOLD}; round ${r.n} scored ${r.score}.` }
  if (!hub.fitsHead(r)) return { l, short: 'no verdict on this head', why: `${l.asset}: the pass of round ${r.n} judged ${r.head.slice(0, 7)} into ${r.base}, and the PR's change is another one now (head ${hub.pr.head.sha.slice(0, 7)} into ${hub.pr.base.ref}). Have the new head judged (round ${r.n + 1}).` }
  return { l, short: 'pass on this head', why: null }
}

// ---- who judges. A gate role or a session that built nothing here judges itself; every other session posts what a reviewer agent reported to it.
const stamp = (kind, env) => { const id = String(env.CLAUDE_CODE_SESSION_ID ?? '').replace(/\W/g, ''); return id ? join(env.CLAUDE_SETUP_TMP || tmpdir(), `claude-setup-${kind}-${id}`) : null }
const noted = (kind, env) => { const f = stamp(kind, env); return f ? read(f).trim() : '' }
const sessionId = (env) => String(env.CLAUDE_CODE_REMOTE_SESSION_ID ?? '').match(/^(?:cse|session)_(\w+)$/)?.[1] ?? null // the laptop has none
const sessionText = (env) => { const id = sessionId(env); return id ? `session_${id}` : 'session unknown' }
const namedBy = (commit) => [...String(commit.commit?.message ?? '').matchAll(/^Claude-Session:\s*https:\/\/claude\.ai\/code\/session_(\w+)/gm)].map((m) => m[1])
// null = this session may judge the PR; else why not. `also`: a role beside the gate roles (a Designer re-plans).
function judgeProblem(hub, env, also = null) {
  const role = noted('role', env), me = sessionId(env), built = () => hub.commits().filter((c) => !(c.parents?.length > 1)), own = me && built().some((c) => namedBy(c).includes(me)) // a merge of main builds nothing
  if (own) return 'the PR\'s commits name this session, and a builder never passes its own work'
  if (role) return GATE_ROLE.test(role) || also?.test(role) ? null : `this session is a ${role.slice(0, 30)}, not a gate role`
  if (!me) return 'this session has no role stamp and does not know its id'
  return built().every((c) => namedBy(c).length) ? null : 'a commit of the PR names no session, so nobody can tell who built it'
}

// ---- the reviewer agents' reports (#1013). The hook step `seen` writes one line per event into a file of this session, and judges nothing; the session
// that called the agent cannot write that file (STAMP). `answers` reads it for one asset, `decided` says which report counts. Lines:
//   ask     a prompt that went to a reviewer agent: its agent id (or `to`, a message), the scores it named, whether it asked for a verdict
//   report  what a reviewer agent answered, with the asset it names: `Judged head <40 hex>` or, without a PR, `Judged asset <name>`
//   posted  a verdict this session put on an asset
const reportsFile = (env) => { const f = stamp('reports', env); return f && `${f}.jsonl` }
const nearTop = (text, re) => filled(text).slice(0, 3).map((l) => l.match(re)?.[1]).find(Boolean)?.toLowerCase() ?? null
const headOf = (text) => nearTop(text, /^[*_`#>\s]*(?:judged\s+head|head\s+judged)\W+([0-9a-f]{40})\b/i)
const assetIn = (text) => nearTop(text, /^[*_`#>\s]*judged\s+asset\W+([\w.-]+)/i)
const sizeOf = (text) => leadLine(text).match(/\(\s*([SML])\b/)?.[1] ?? null
const TOLD = /(?<![a-z0-9])Gate[\s*_`]+(\d(?:[.,]\d+)?)[\s*_`]*\/[\s*_`]*5(?!\d)(?:[^\n]{0,60}?\b(?:round|runde)\s+(\d+))?|(?:^|["'`*_])[ \t]*Gate pass(?:ed)?\b/gim // "a counted gate pass" in a sentence is talk
const VERDICT = /\bgate\b|\bverdict\b|\bjudged\s+(?:head|asset)\b/i
export function seen(input, env = process.env, now = Date.now()) {
  const session = String(input?.session_id ?? '')
  if (!session.replace(/\W/g, '')) return
  const f = reportsFile({ ...env, CLAUDE_CODE_SESSION_ID: session }), t = input.tool_input ?? {}, by = String(input.agent_type ?? ''), agent = String(input.agent_id ?? '')
  const note = (row) => appendFileSync(f, `${JSON.stringify({ at: new Date(now).toISOString(), ...row })}\n`)
  const stop = input.hook_event_name === 'SubagentStop'
  if (!stop && input.tool_name !== 'SubagentHandback') {
    const type = String(t.subagent_type ?? ''), to = String(t.to ?? ''), text = String(t.prompt ?? t.message ?? ''), ran = input.tool_response ?? {}
    if (REVIEWER.test(by) || !(to || REVIEWER.test(type))) return // what a reviewer itself sends is no prompt
    const told = [...text.matchAll(TOLD)].map((m) => ({ score: m[1] ? Number(m[1].replace(',', '.')) : 5, round: m[2] ? Number(m[2]) : null }))
    return note({ t: 'ask', type, to, agent: String(ran.agentId ?? ''), name: String(t.name ?? ''), told, gate: VERDICT.test(text), running: ran.status === 'async_launched', from: new Date(now - (Number(ran.totalDurationMs) || 0)).toISOString() }) // a foreground call ends after its agent answered
  }
  if (!REVIEWER.test(by)) return
  const text = String((stop ? input.last_assistant_message : t.message) ?? '').replace(/^\s*(?:```\w*[ \t]*\r?\n)?[\s`]*/, '') // a report in a code fence is one
  const h = parseHeadline(text), head = headOf(text), asset = assetIn(text)
  if (stop && !(h && (head || asset)) && lines(f).findLast((r) => r.agent === agent || r.to)?.back) return // an agent that handed its report back only says goodbye when it stops
  note({ t: 'report', type: by, agent, back: !stop, read: !!h, score: h?.score ?? null, text: h?.text ?? null, important: !!h?.important, head, asset, gate: /\bgate[\s*_`:]+(?:\d|fail|pass)|\bjudged\s+(?:head|asset)\b/i.test(text) })
}
const lines = (f) => (f ? read(f) : '').split('\n').filter(Boolean).map((x) => { try { return JSON.parse(x) } catch { return { t: 'broken' } } })

// The reviewers' answers on one asset, oldest first. `heads`: the PR's commits, oldest first (null: an asset without a PR). Each has
//   used    a verdict on the asset came after it: on its commit or a later one
//   blind   it names no asset, or its agent was asked for a verdict and is silent, so it may be a fail on any asset
//   until   a silent one: another of its type speaks for it when it was asked after this (it ended then, or it has had 30 minutes)
//   from    when its agent was started (null: the hook did not see that prompt)
//   told    the scores its agent's prompts had named; the headline of a round that is over is history
function answers(l, heads, env) {
  const rows = lines(reportsFile(env)), asks = rows.filter((r) => r.t === 'ask'), time = Date.parse, list = []
  const rank = (head) => (heads ? heads.indexOf(head) : 0), isAgent = (to) => asks.some((a) => a.agent === to || a.name === to)
  const over = (x, a) => l.rounds.some((o) => o.n === x.round && o.score === x.score && time(o.at) <= time(a.from))
  const add = (r) => {
    const start = asks.find((a) => a.agent && a.agent === r.agent)
    const sent = asks.filter((a) => a === start || (a.to && start && time(a.from) >= time(start.from) && time(a.from) <= time(r.at) && (a.to === r.agent || a.to === start.name || !isAgent(a.to))))
    if (r.blind && !r.gate && start && !sent.some((a) => a.gate)) return // a question that asked for no verdict got none
    list.push({ ...r, i: list.length, from: start?.from ?? null, told: sent.flatMap((a) => a.told.filter((x) => !over(x, a)).map((x) => x.score)) })
  }
  const cover = (x, v) => { x.used ||= x.blind ? v.whole : rank(v.head) < 0 || rank(x.head) <= rank(v.head) }
  for (const r of rows) {
    if (r.t === 'broken') add({ ...r, at: new Date(0).toISOString(), blind: true })
    if (r.t === 'posted' && r.ref === l.asset) for (const x of list) cover(x, r)
    if (r.t === 'ask' && r.gate && r.agent && !rows.some((x) => x.t === 'report' && x.agent === r.agent)) add({ type: r.type, agent: r.agent, at: r.from, gate: true, blind: true, silent: true, until: r.running ? time(r.from) + 30 * 60_000 : time(r.at) })
    if (r.t !== 'report') continue
    if (!r.read || !(r.head || r.asset)) { add({ ...r, blind: true }); continue }
    for (const x of list) x.used ||= !!x.blind && x.agent === r.agent // it has given its report by now
    const here = heads ? rank(r.head) >= 0 : r.asset === l.asset.toLowerCase(), before = heads && list.findLast((x) => x.agent === r.agent && x.head === r.head)
    if (here && !(before && before.score === r.score)) add(r) // said again on one commit is one report
  }
  const own = rows.filter((r) => r.t === 'posted' && r.ref === l.asset).map((r) => r.round)
  for (const o of l.rounds) if (!own.includes(o.n)) for (const x of list) if (time(x.at) <= time(o.at)) cover(x, { head: o.head, whole: o.pass }) // a verdict of another session, or one typed by hand
  return list
}
// Why an answer cannot count, or null. A fail counts however it came about; a pass needs an agent that was free to say something else.
function flawOf(r, heads, bar) {
  if (r.t === 'broken') return 'is damaged in this session\'s reports file'
  if (r.silent) return 'has not come yet'
  if (!r.read || (heads && r.score === 5 && r.text === null)) return 'does not open with "Gate <score>/5 (<size>)"'
  if (r.blind) return `has no line "Judged ${heads ? 'head <40 hex>' : 'asset <name>'}" below its headline`
  if (!(r.score >= bar)) return null
  if (!r.from) return 'came from an agent whose prompt the hook did not see'
  if (r.told.includes(r.score)) return 'gives the score its prompt had already named; ask a new reviewer with placeholders, never with the finished headline'
  return scoreProblem(r, bar) ? `is rounded to ${r.text}; a pass below 5 is the exact mean with two decimals` : null
}
// The deciding one of the reports that count. Per commit the lowest agent type decides, and of one type the lowest report, of three agents the median
// (gate.md, Scored gates). A fail on an older commit comes before the pass on a newer one.
function decisive(rows, heads, bar) {
  const low = (rs) => [...rs].sort((a, b) => (a.score ?? -1) - (b.score ?? -1)), group = (rs, key) => [...new Set(rs.map((r) => r[key]))].map((v) => rs.filter((r) => r[key] === v))
  const ofType = (rs) => low(rs)[rs.length === 3 && new Set(rs.map((r) => r.agent)).size === 3 ? 1 : 0]
  const perHead = group([...rows].sort((a, b) => (heads ? heads.indexOf(a.head) - heads.indexOf(b.head) : 0)), heads ? 'head' : 't').map((rs) => low(group(rs, 'type').map(ofType))[0])
  return perHead.find((r) => !(r.score >= bar)) ?? perHead.at(-1)
}
// What this session's reviewers say on an asset: { report, important, fail }, or { why, held } when nothing counts. An answer that cannot count holds every
// pass back until its agent, or one of its type that was asked after it, gives one that counts; so no fail is lost because nobody could read it.
function decided(l, heads, important, env) {
  const all = answers(l, heads, env), open = all.filter((r) => !r.used), imp = important || l.important || open.some((r) => r.important), bar = threshold(imp)
  const good = all.filter((r) => !flawOf(r, heads, bar)), report = decisive(good.filter((r) => !r.used), heads, bar)
  if (report && !(report.score >= bar)) return { report, important: imp, fail: true }
  const speaksFor = (g, r) => (g.agent === r.agent ? g.i > r.i : g.type === r.type && !!g.from && Date.parse(g.from) > (r.until ?? Date.parse(r.at)))
  const held = open.findLast((r) => flawOf(r, heads, bar) && !good.some((g) => speaksFor(g, r)))
  if (held) return { held: true, why: `the ${held.type ?? 'last'} report of ${held.at.slice(11, 16)} UTC ${flawOf(held, heads, bar)}. No pass counts until ${held.type ? `that agent, or a ${held.type} asked after it, reports on ${l.asset}` : 'a separate Reviewer thread posts its own verdict'}` }
  return report ? { report, important: imp, fail: false } : { why: `no reviewer report on ${l.asset} is noted since the last verdict` }
}

// ---- picture card: a hub, start screen, main menu or art/visual style is shown as pictures from current games before anything is built. The hook does not
// guess whether a text means a NEW one: a text that names one at all carries a `Picture card:` line (the card link, or `none, because <reason>`).
const THING = /\b(?:hubs?|start[\s_-]*(?:screens?|bildschirm\w*)|(?:title|titel)[\s_-]*(?:screens?|bildschirm\w*)|main[\s_-]*menus?|haupt[\s_-]*men(?:ü|ue|u)\w*|art[\s_-]*styles?|visual[\s_-]*styles?|(?:kunst|grafik|art)[\s_-]*stil\w*|visuell[\p{L}\d]*[\s_-]+stil\w*)(?![\p{L}\d])/iu
export const namesLook = (text) => THING.test(String(text).replace(/docker[\s_-]*hub|github[\s_-]*hub|hub\.docker\.com/gi, ''))
const PICTURE_LINE = /^[ \t>*_-]*Picture card:[ \t*_`]*(?:\[[^\]]*\]\()?(#?cmsg_\w+|https?:\/\/[^\s)]*cmsg_\w+[^\s)]*)/im
const PICTURE_NONE = /^[ \t>*_-]*Picture card:[ \t*_`]*none,[ \t]*because[ \t]+(?![<.\s])\S/im
export const pictureOk = (text) => PICTURE_LINE.test(String(text)) || PICTURE_NONE.test(String(text)) // a real card id, not any URL
const PICTURE_ASK = 'a `Picture card: <cmsg link>` line, or `Picture card: none, because <reason>` (gate.md, Picture card first)'
const pictureProblem = (pr) => { const text = `${pr.title ?? ''}\n${pr.body ?? ''}`; return namesLook(text) && !pictureOk(text) ? `gate check: this PR names a hub, start screen, main menu or art/visual style but its body has no ${PICTURE_ASK}. A new one is shown to yskills as pictures with references from current games BEFORE the build; for work on an existing one write the "none, because" line.` : null }

// Thread side (UserPromptSubmit). The picture rule never stops a thread: the brief names a hub, start screen, main menu or art/visual style without the line, so the thread decides which it is.
export const gateBrief = (brief) => namesLook(brief) && !pictureOk(brief) ? `Picture check (gate.md, Picture card first): this brief names a hub, start screen, main menu or art/visual style without ${PICTURE_ASK}. If it introduces a new one, do no work and tell the coordinator (message_coordinator); if it works on an existing one, go on and say so in your first reply.` : ''

// ---- #867 owner rows: a verdict that would be counted as a pass needs a green rows report when the project files hold OWNER-REGRESSIONS.md (gate.md, Owner regression rows).
// `Owner rows: <path>` (or `Build check: <path>`, slice 4) names the report; a verdict that names a `Pre-gate:` file takes its rows from that file. The list is read from the first root only, as in pregateCheck.
const ROWS_LINE = /^[ \t>*_-]*(?:Owner rows|Build check):[ \t*_`]*(\S+?)[ \t*_`]*$/im
const PREGATE_LINE = /^[ \t>*_-]*Pre-gate:[ \t*_`]*(?:(plan|gate)\s+)?(\S+?)[ \t*_`]*$/im
export function rowsProblem(body, env = process.env) {
  const roots = [env.CLAUDE_SETUP_PROJECT_FILES, '/mnt/project-files', '/mnt/attach/project-files'].filter((d) => d && existsSync(d))
  const listFile = roots[0] && join(roots[0], 'OWNER-REGRESSIONS.md')
  if (!listFile || !existsSync(listFile)) return null // no list, no rows check
  if (typeof rules.ownerRows !== 'function' || typeof rules.ownerRowProblems !== 'function') return 'gate owner rows: the installed rule-guard.mjs is older than the counter and cannot read the rows; refresh the installed guards (node install.mjs, or a new cloud thread).'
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

// ---- Bash, decided by command position: one small tokenizer gives argv lists; text inside quotes, a commit message or an echo is data.
const base = (p) => String(p).split(/[\\/]/).pop().replace(/\.exe$/i, '')
const WRAPPERS = new Set(['env', 'command', 'sudo', 'time', 'nohup', 'exec', 'builtin'])
const WRITERS = new Set(['rm', 'unlink', 'shred', 'mv', 'tee', 'truncate', 'dd', 'ln', 'install', 'touch', 'chmod', 'chown', 'rsync', 'cp', 'curl', 'wget', 'patch', 'split', 'unzip', 'set-content', 'add-content', 'out-file', 'remove-item', 'new-item', 'copy-item', 'move-item', 'del', 'ri'])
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
  let a = [...c.argv], env = false, wrapped = false // wrapped: env in front of the command (#1013: env -i clears what the counter reads)
  const sets = [] // NAME=value prefixes (#946: GIT_DIR and GIT_WORK_TREE point git at another tree)
  let chdir = null // env -C / sudo -D: the folder the command runs in (#946)
  for (;;) {
    while (a.length && /^[A-Za-z_]\w*=/.test(a[0])) { env ||= SETUP_VAR.test(a[0]); sets.push(a.shift()) }
    const w = a.length ? base(a[0]) : ''
    if (KEYWORDS.has(w)) { a.shift(); continue }
    if (WRAPPERS.has(w)) { wrapped ||= w === 'env'; a.shift(); while (a.length && (a[0].startsWith('-') || /^[A-Za-z_]\w*=/.test(a[0]))) { env ||= SETUP_VAR.test(a[0]); if (/^[A-Za-z_]\w*=/.test(a[0])) sets.push(a[0]); const f = a.shift(); const k = /^-[A-Za-z]/.test(f) ? [...f.slice(1)].findIndex((ch) => (WRAP_VALUE[w] ?? '').includes(ch)) + 1 : 0; if (k > 0 && f[k] === ({ env: 'C', sudo: 'D' })[w]) chdir = f.slice(k + 1) || a[0]; else if (f === '--chdir') chdir = a[0]; else if (f.startsWith('--chdir=')) chdir = f.slice(8); if (needsValue(f, WRAP_VALUE[w] ?? '') || LONG_VALUE.has(f)) a.shift() } continue }
    if (w === 'timeout' || w === 'nice') { // own flags (some take a value), timeout also its duration
      a.shift()
      while (a.length && a[0].startsWith('-')) { const v = /^-[ksn]$/.test(a[0]) || LONG_VALUE.has(a[0]) || a[0] === '--adjustment'; a.shift(); if (v) a.shift() }
      if (w === 'timeout') a.shift()
      continue
    }
    break
  }
  if (a.length && ['export', 'declare', 'typeset'].includes(base(a[0]))) env ||= a.some((x) => SETUP_VAR.test(x))
  return { a0: a.length ? base(a[0]) : '', args: a.slice(1), redirs: c.redirs, env, wrapped, sets, chdir, body: c.body ?? c.ref?.body }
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
const MERGE_DOOR = /pulls\/[^\s/]*\/(?:ccr\/auto_)?merge|repos\/[^\s/]+\/[^\s/]+\/merges\b|mergePullRequest|enablePullRequestAutoMerge/ // the PR merge, its auto route and the branch merge (POST .../merges)
const flat = (a) => posix.normalize(a.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))) // %-escapes (each on its own), doubled slashes, /./ and /../ read as the route they reach

// A merge goes through the counter. Comments are not read here: a verdict posted through plain gh carries no sum, so it never leads to a merge.
function ghProblem(s, ctx = {}) {
  const w = [] // the subcommand words: flags and the value of -R/--repo dropped
  for (let j = 0; j < s.args.length; j++) { const x = s.args[j]; if (/^(-R|--repo)$/.test(x)) j++; else if (!x.startsWith('-')) w.push(x) }
  const gh = s.a0.toLowerCase() === 'gh'
  const merge = (gh && w[0] === 'pr' && w[1] === 'merge') || ((!gh || w[0] === 'api') && s.args.some((a) => MERGE_DOOR.test(a) || MERGE_DOOR.test(flat(a)))) // gh api, curl and wget reach the same routes
  if (merge && finderProblem(ctx.role)) return finderProblem(ctx.role)
  return merge ? 'gate ledger: a merge goes through the counter (gate.md, Rounds): "' + CLI + ' merge <owner/repo#n> [--squash|--merge|--rebase] [--delete-branch]". It refuses a PR without a counted pass.' : null
}

// The session files the guards write in the temp dir: the role (who may judge), the brief lock and the reviewer reports.
const STAMP = /claude-setup-(?:(?:role|spawnrole|badbrief|model|brief|artifacts|reports)-|[a-z]*-?[*?[{])/
// The session transcripts (M53): every origin proof reads them, so a thread never writes one by hand.
const TRANSCRIPT = /\.claude[\\/]projects[\\/](?:.*[\\/])?[^\\/]*\.jsonl$/
// A path compared lexically: .., ./ and // collapse and backslashes read as slashes, so <dir>/x/../ledger.json is the ledger. A NAME= prefix stays.
const lexical = (p) => posix.normalize(String(p).replace(/\\/g, '/'))
const lexicalWord = (w) => { const m = String(w).match(/^([-\w]*=)?([\s\S]*)$/); return `${m[1] ?? ''}${lexical(m[2])}` }
// What may name the counter file without being the counter: plain reads only (find and awk can run code or write a copy); git and sed only in
// their safe forms below, and no read writes through a redirect.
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
  // Only the ledger itself is protected: the dir and a file directly in it. Files below gate/<asset>/ are free.
  const dirRe = dir ? new RegExp(`^(?:[-\\w]*=)?${lexical(dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/+$/, '')}(?:/[^/]*)?$`) : null
  const named = (w) => !/\s/.test(w) && [w, lexicalWord(w)].some((x) => STAMP.test(x) || dirRe?.test(x) || /^(?:[-\w]*=)?(?:.*\/)?(?:project-files|\.claude\/claude-setup)\/gate(?:\/[^/]*)?$/.test(x) || GUARD_FILE.test(x) || TRANSCRIPT.test(x))
  const msg = 'gate ledger: the round counter is written only by gate-rounds.mjs (gate.md, Rounds), never by hand; nor are the installed guards (a claude-setup PR) or a session transcript (~/.claude/projects/**/*.jsonl, M53).'
  if (list.some((s) => s.env) && list.some((s) => s.a0 === 'node' && s.args.some((a) => base(a) === 'gate-rounds.mjs'))) return 'gate ledger: variables such as CLAUDE_SETUP_* or HOME are not set in a call that runs the counter; they would point it at other files (gate.md, Rounds).'
  // Any other command that names the counter and is no plain read (a copy, node -e, an import, a symlink) is refused, so a renamed script cannot judge.
  if (/gate-rounds\.mjs/.test(cmd) && !list.every((s) => isCounterCall(s) || readsOnly(s))) return 'gate ledger: gate-rounds.mjs is run only as "node ~/.claude/claude-setup/gate-rounds.mjs <verb> <asset> ..." (gate.md, Rounds); a changed copy would judge by its own rules. To read the file use the Read or Grep tool.'
  const home = ctx.home ?? (process.env.CLAUDE_SETUP_HOME || homedir())
  let cwd = ctx.cwd ?? process.cwd() // #946: moved by every cd before a command of this call
  for (const s of list) {
    if (/^(cd|pushd)$/.test(s.a0)) cwd = reach(s.args.find((a) => !a.startsWith('-')) ?? '~', cwd, home) // its own redirect is still checked below
    if (setWrite(s, s.chdir ? reach(s.chdir, cwd, home) : cwd, home)) return MIRROR_MSG
    if (/^(gh|curl|wget|http|https|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/i.test(s.a0)) { const r = ghProblem(s, ctx); if (r) return r }
    if (s.redirs.some((r) => !/\s/.test(r) && (named(r) || GUARD_FILE.test(r)))) return msg
    const script = s.a0 === 'node' ? s.args.find((a) => base(a) === 'gate-rounds.mjs') ?? s.args.find((a) => !a.startsWith('-')) : null
    if (script && base(script) === 'gate-rounds.mjs') {
      const verb = s.args[s.args.indexOf(script) + 1]
      if (verb === 'status' || verb === undefined) continue
      if (verb === 'seen') return 'gate ledger: "seen" is the hook step that notes what reviewer agents report; it is never run by hand (gate.md, Rounds).'
      if (!GUARD_FILE.test(script)) return `gate ledger: "${verb}" runs only from the installed copy, "${CLI} ${verb} ..."; a file of that name anywhere else is not the counter (gate.md, Rounds).`
      if (verb === 'merge' && finderProblem(ctx.role)) return finderProblem(ctx.role)
      if (list.length !== 1 || /\$\(|`/.test(cmd)) return `gate ledger: "${verb}" runs as the only command of the call, without substitution, so it can be read (gate.md, Rounds).`
      if (s.sets.length || s.wrapped || s.args[0] !== script) return `gate ledger: "${verb}" runs without variables, env or a node option (--env-file) in front of it: a session id, PATH or a temp dir set for the call would change what the counter reads (gate.md, Rounds).`
      continue
    }
    const writes = WRITERS.has(s.a0.toLowerCase()) || (s.a0 === 'sort' && s.args.some((x) => /^-[a-zA-Z]*o|^--output/.test(x))) || (s.a0 === 'perl' && s.args.some((x) => /^-[a-zA-Z]*i/.test(x))) || (s.a0 === 'sed' && s.args.some((x) => /^-[a-zA-Z]*i|^--in-place/.test(x)))
    const toCp = /^(cp|copy-item|rsync)$/i.test(s.a0) && !s.args.some((x) => /^-[a-zA-Z]*t|^--t/.test(x)) // only the destination is written
    if (writes && (toCp ? s.args.slice(-1) : s.args).some(named)) return msg
    // #880: the mirror verb copies a guard set into ~/.claude/claude-setup
    const a0 = base(s.a0).toLowerCase()
    if (a0 === 'node') {
      const at = s.args.findIndex((a) => !a.startsWith('-'))
      if (at >= 0 && base(s.args[at]) === 'team-guard.mjs' && s.args[at + 1] === 'mirror' && !s.args.slice(0, at).some((a) => /^(-e|-p|--eval|--print)$/.test(a))) return MIRROR_MSG
      if (s.args.some((a) => /^(-e|-p|--eval|--print|--input-type)(=|$)/.test(a)) && s.args.some((a) => a.includes('mirror('))) return MIRROR_MSG
    }
  }
  return null
}
const MIRROR_MSG = 'rule-guard: the installed guard set (~/.claude/claude-setup) and the plugins dir (~/.claude/plugins: the plugin record and every plugin root) are written only by plugins-refresh.sh and cloud/setup.sh, never by hand (#880, #946); a guard change goes through a claude-setup PR.'

// #946: a write is judged by the path it reaches: ~ and $HOME expand, a relative word is read from the cwd (moved by each cd before it in the
// same call). Guarded: everything in ~/.claude/claude-setup but gate/ (the ledger rules above own it), and the whole ~/.claude/plugins.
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
// Whether a command writes into a guarded path, every target reached from cwd; a read or a test run writes none.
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
  // tar -c writes its archive (-f)
  // its archive: the word after f's cluster, or the rest of a dash cluster after f (-cfz names z), fail closed on both
  if (a0 === 'tar' && mode('c', '--create')) return s.args.some((a, i) => { const m = a.match(new RegExp(`^(${i ? '-' : '-?'})[a-zA-Z]*f([a-zA-Z]*)$|^--file(?:=(.*))?$`)); return !!m && [m[3] ?? s.args[i + 1], m[1] && m[2]].some((v) => v && guardedPath(at(v))) })
  const writes = WRITERS.has(a0) || a0 === 'scp' || (a0 === 'sort' && s.args.some((x) => /^-[a-zA-Z]*o|^--output/.test(x))) || (a0 === 'perl' && s.args.some((x) => /^-[a-zA-Z]*i/.test(x))) || (a0 === 'sed' && s.args.some((x) => /^-[a-zA-Z]*i|^--in-place/.test(x)))
  if (!writes) return false
  // a delete takes nothing over: in ~/.claude/claude-setup it is refused only on the set itself (the dir, a top-level .mjs/.sh/.json,
  // git-hooks/, docs/, .claude/), a scratch folder there stays free; in ~/.claude/plugins a missing hooks.json would turn the guards off
  // a glob in a guarded tree (rm ~/.claude/claude-setup/*) and a delete of ~ or ~/.claude are refused too
  // a glob counts by the folder before its first glob character: that folder holding or inside a guarded tree is refused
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

// #785: a Researcher finds, it does not build or merge (docs/TEAMS.md, Sizes row S). The refusal names the next step.
export const FINDER_ROLE = /^researcher$/i
export const finderProblem = (role) => FINDER_ROLE.test(role ?? '') ? `gate ledger: a ${String(role).slice(0, 30)} finds and reports, it does not merge. Send the fix to the coordinator (message_coordinator): it starts a \`Programmer · fix <what>\` thread at size S (docs/TEAMS.md, Sizes row S).` : null

const POSTS = /^mcp__github__(add_issue_comment|pull_request_review_write|update_pull_request|add_reply_to_pull_request_comment|add_comment_to_pending_review)$/
const MERGES = /^mcp__github__(merge_pull_request|enable_pr_auto_merge)$/
const assetOf = (input) => `${String(input.owner ?? 'owner').toLowerCase()}/${String(input.repo ?? 'repo').toLowerCase()}#${input.pullNumber ?? input.issue_number ?? input.pull_number ?? 'n'}`

// A Write or Edit target that is the ledger of a named asset: a file directly in the ledger dir (or the project-files/gate folder).
const ledgerFile = (file, dir) => {
  const f = lexical(file)
  return [dir, '/mnt/project-files/gate'].some((d) => {
    const root = `${lexical(d).replace(/\/+$/, '')}/`
    const rel = f.startsWith(root) ? f.slice(root.length) : f.includes('project-files/gate/') ? f.split('project-files/gate/').pop() : null
    return rel !== null && !rel.includes('/')
  })
}
// PreToolUse, without a network: the doors around the counter. ctx: { dir, role, cwd, home }. Returns a reason or null.
export function gateStep(tool, input = {}, ctx = {}) {
  const dir = ctx.dir ?? ledgerDir()
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    const file = String(input.file_path || input.notebook_path || '')
    if (STAMP.test(file)) return 'gate ledger: the role stamp, the brief lock and the reviewer reports of a session are written only by the hooks (security review 2026-11-12), never by hand.'
    if (TRANSCRIPT.test(lexical(file))) return 'gate ledger: a session transcript (~/.claude/projects/**/*.jsonl) is never written by hand: the origin proofs of the role lock read it (M53).'
    if (ledgerFile(file, dir)) return `gate ledger: the round counter is written only by gate-rounds.mjs (gate.md, Rounds), never by hand; a verdict is counted with "${CLI} record <name> --body-file <f>" (a PR: "post <owner/repo#n> --body-file <f>").`
    if (GUARD_FILE.test(file)) return 'gate ledger: the installed guards are changed only through claude-setup (a PR), never in place.'
    if (file && guardedPath(reach(file, ctx.cwd ?? process.cwd(), ctx.home ?? (process.env.CLAUDE_SETUP_HOME || homedir())))) return MIRROR_MSG
  }
  if (tool === 'Bash' || tool === 'PowerShell') return bashProblem(String(input.command ?? ''), dir, ctx)
  if (tool === 'mcp__github__create_pull_request') return pictureProblem(input)
  if (MERGES.test(tool)) return finderProblem(ctx.role) ?? `gate ledger: a merge goes through the counter, which reads the PR's verdict first: "${CLI} merge ${assetOf(input)}" (gate.md, Rounds).`
  if (POSTS.test(tool) && parseHeadline(input.body ?? input.comment ?? '')) return `gate ledger: a verdict typed into a comment is not counted. Write it to a file and run "${CLI} post ${assetOf(input)} --body-file <f>" (gate.md, Rounds).`
  return null
}

// ---- CLI
const USAGE = `usage: gate-rounds.mjs <cmd> <asset> [...]   asset = owner/repo#pr, or the name of something that has no PR
  status                      where it stands: "pass on this head", "no pass on this head" or "no verdict on this head", and what the next round needs
  post --body-file <f>        post the verdict <f> opens with on the PR; the round, the judged commit and the sum are written for you
  merge [--squash|--merge|--rebase] [--delete-branch]   merge the PR if its newest verdict passes and fits the head
  replan --plan <file> [--why "<reason>"]   open rounds 4 to 6 with a new plan: on Fable, or on Opus with the reason
  card --ref <cmsg id>        open three more rounds after a card to yskills
  record --body-file <f>      count the verdict <f> opens with for a named asset: a video, an image set`
const VERBS = ['status', 'post', 'merge', 'replan', 'card', 'record']
const flag = (args, name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] ?? null }
const fail = (text) => ({ code: 2, text })
const done = (text) => ({ code: 0, text })
const nextNote = (l) => { const n = lastRound(l) + 1; return `Next: ${roundProblem(l, n) ?? `round ${n} may run.`}` } // said when a round is counted, before any work on the next one (#598)
const notePosted = (env, row) => { const f = reportsFile(env); if (f) try { appendFileSync(f, `${JSON.stringify({ t: 'posted', at: new Date().toISOString(), ...row })}\n`) } catch { /* the PR's own comment time cuts the reports then */ } }
// The findings below the two opening lines: the typed headline goes, a sha line goes when it says nothing else.
const findings = (body) => {
  const ls = body.split(/\r?\n/), lead = leadLine(body)
  ls.splice(ls.findIndex((l) => l.trim() === lead), 1)
  const at = ls.findIndex((l) => l.trim())
  if (at >= 0 && /^\W*(?:judged\s+head|head\s+judged)\W+[0-9a-f]{7,40}\W*$/i.test(ls[at])) ls.splice(at, 1)
  return ls.join('\n').trim()
}

const headsOf = (hub) => [...new Set([...hub.commits().map((c) => c.sha), hub.pr.head.sha])] // oldest first
function postVerdict(hub, body, env) {
  const { ref, pr } = hub, head = parseHeadline(body), size = sizeOf(body)
  if (!head) return fail(`post: --body-file <f> must start with the verdict headline, ${HEADLINE_FIRST}`)
  if (head.score === 5 && head.text === null) return fail('post: a verdict on a PR carries its score, "Gate <score>/5 (<size>)"; "Gate pass" counts only for an asset without a PR (gate.md, Rounds).')
  if (!size) return fail('post: the headline names the size, "Gate <score>/5 (<S|M|L>)" (gate.md, Rounds).')
  const l = hub.ledger(), round = lastRound(l) + 1, late = roundProblem(l, round)
  if (late) return fail(`post: ${late}`)
  const heads = headsOf(hub), notJudge = judgeProblem(hub, env)
  let by = 'separate session', sha = headOf(body), important = head.important || l.important || hub.touchesCheck()
  if (notJudge) {
    const { report, why, important: imp } = decided(l, heads, important, env)
    if (!report) return fail(`post: ${why}. This session cannot judge ${ref} itself (${notJudge}), so it posts what a fresh reviewer agent (code-reviewer, security-reviewer, evaluator ...) reported to it; the report opens with "Gate <score>/5 (<size>)" and "Judged head <40 hex>". Or ask the coordinator for a separate Reviewer thread (gate.md, Rounds).`)
    if (report.score !== head.score || (sha && sha !== report.head)) return fail(`post: the report that decides is the ${report.type}'s ${report.text ? `${report.text}/5` : 'fail'} on ${report.head.slice(0, 7)} (the lowest since the last verdict, of three by one agent type the median), and this body says ${head.text ? `${head.text}/5` : 'fail'}${sha ? ` on ${sha.slice(0, 7)}` : ''}. Post that report (gate.md, Rounds).`)
    by = report.type; sha = report.head; important = imp
  } else {
    if (!sha) return fail('post: the body names the judged commit in full, on the line after the headline: "Judged head <40 hex>" (git rev-parse HEAD).')
    if (!heads.includes(sha)) return fail(`post: ${sha} is no commit of ${ref}; its head is ${pr.head.sha}.`)
    const last = l.rounds.at(-1)
    if (last?.head === sha && last.score === head.score && last.by === by && last.session === (sessionId(env) ?? 'unknown')) return fail(`post: this verdict is already on the PR as round ${last.n}.`)
  }
  const bar = threshold(important), bad = scoreProblem(head, bar), pass = head.score !== null && head.score >= bar
  if (bad) return fail(bad)
  const red = pass ? rowsProblem(body, env) : null
  if (red) return fail(red)
  const score = head.text === null ? 'fail' : `${head.text.replace(',', '.')}/5`
  const text = `Gate ${score} (${size}, round ${round})${important ? ' [important]' : ''}\nJudged head ${sha} into ${pr.base.ref}, by ${by} in ${sessionText(env)}`
  const full = `${signed(ref, text)}\n\n${findings(body)}`.trim()
  if (full.length > 65_000) return fail(`post: the body has ${full.length} characters, GitHub takes 65,536; shorten it.`)
  const sent = JSON.parse(hub.send('POST', `issues/${hub.n}/comments`, { body: full }))
  notePosted(env, { ref, round, head: sha, whole: !notJudge }) // a judge's own verdict has weighed what its reviewers said
  return done(`posted: round ${round} of ${ref}, ${score}, ${pass ? 'a pass' : `no pass (the bar is ${bar})`}. ${sent.html_url ?? ''}\n${nextNote(recordRound(l, { round, score: head.score, important }))}`)
}

function mergePr(hub, flags, env) {
  const kinds = ['--squash', '--merge', '--rebase'], { ref, pr } = hub
  if (flags.includes('--auto')) return fail('merge: --auto is gone, because a push after it would not be checked again. Merge when CI is green.')
  if (flags.some((f) => ![...kinds, '--delete-branch'].includes(f)) || flags.filter((f) => kinds.includes(f)).length > 1) return fail('merge: only one of --squash --merge --rebase, plus --delete-branch')
  if (pr.merged) return fail(`merge: ${ref} is already merged.`)
  if (pr.state !== 'open' || pr.draft) return fail(`merge: ${ref} is ${pr.draft && pr.state === 'open' ? 'a draft; mark it ready first' : 'closed'}.`)
  const { l, why } = standing(hub)
  if (why) return fail(why)
  const late = decided(l, headsOf(hub), hub.touchesCheck(), env)
  if (late.held) return fail(`merge: ${late.why} (gate.md, Rounds).`)
  if (late.fail) return fail(`merge: the ${late.report.type} reported ${late.report.text ? `${late.report.text}/5` : 'a fail'} on ${late.report.head.slice(0, 7)} after the last verdict was posted. Post it first (gate.md, Rounds).`)
  const picture = pictureProblem(pr)
  if (picture) return fail(picture)
  if (!rules.CONVENTIONAL?.test(pr.title)) return fail(`merge: the PR's title becomes the commit on ${pr.base.ref}, and "${String(pr.title).slice(0, 80)}" is no conventional commit ("fix: ...", "feat(scope): ..."). Change the title first.`)
  const kind = (flags.find((f) => kinds.includes(f)) ?? '--squash').slice(2)
  try { hub.send('PUT', `pulls/${hub.n}/merge`, { sha: pr.head.sha, merge_method: kind, commit_title: `${pr.title} (#${hub.n})` }) } catch (e) { return fail(`merge: GitHub did not merge ${ref} (${ghText(e)}). 409: the head moved since the check, run it again. 405: it is not mergeable yet, or a required check is missing.`) }
  // Only the PR's own branch (a fork's branch of the same name is not this repo's), and a failed delete leaves a merged PR merged.
  if (!flags.includes('--delete-branch') || pr.head.repo?.full_name?.toLowerCase() !== hub.repo) return done(`merged ${ref}`)
  try { hub.send('DELETE', `git/refs/heads/${pr.head.ref.split('/').map(encodeURIComponent).join('/')}`) } catch { return done(`merged ${ref} (the branch was not deleted)`) }
  return done(`merged ${ref}, branch deleted`)
}

// replan and card, the same for a PR and a named asset: `save(line, more, ledger)` writes the comment or the file. notJudge: why this session may not re-plan.
function openRounds(cmd, l, rest, env, notJudge, save) {
  const need = due(l), last = lastRound(l), notDue = `${cmd}: not due: ${l.asset} stands at round ${last}. ${nextNote(l)}`
  if (cmd === 'card') {
    const id = String(flag(rest, '--ref') ?? '').match(/cmsg_\w+/)?.[0]
    if (!id) return fail('card: --ref <cmsg id> of the card to yskills is required')
    if ((l.cards ?? []).includes(id)) return fail(`card: ${id} already opened rounds of ${l.asset}; a card counts once`)
    if (need !== 'card') return fail(notDue)
    return save(`Card ${id} after round ${last}, in ${sessionText(env)}`, '', { ...l, cards: [...(l.cards ?? []), id], card: { ref: id, round: last, at: new Date().toISOString() } })
  }
  if (need !== 'replan') return fail(notDue)
  const plan = flag(rest, '--plan'), why = String(flag(rest, '--why') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), model = noted('model', env)
  if (notJudge) return fail(`replan: ${notJudge}. The plan for rounds 4 to 6 comes from a session that did not build it: a gate role or a Designer (gate.md, Rounds).`)
  if (!plan || read(plan).trim().length < 200) return fail('replan: --plan <file> with the new plan (goal, constraints, what changes, done-test) is required')
  if (model && !/fable|opus/i.test(model)) return fail(`replan: a new plan is made on Fable, or on Opus while Fable has no credits; this session runs on ${model} (docs/TEAMS.md, Models line).`)
  if (!/fable/i.test(model) && !why) return fail(`replan: this session runs on ${model || 'an unknown model'}; say why the plan is not made on Fable: --why "<reason>" (docs/TEAMS.md, Models line).`)
  return save(`Re-plan after round ${last}, on ${model || 'an unknown model'} in ${sessionText(env)}${why ? `, because ${why}` : ''}`, `\nPlan: ${plan.split(/[\\/]/).at(-1)}`, { ...l, director: { model: model || 'unknown', plan, round: last, at: new Date().toISOString() } })
}

// An asset without a PR: its rounds live in a JSON file (ledgerDir).
function named(cmd, asset, rest, env) {
  const dir = ledgerDir(env), role = noted('role', env)
  let l
  try { l = readLedger(dir, asset) } catch (e) { return fail(`the ledger of ${asset} is unreadable (${e.message}) and is not reset: tell the coordinator, the count stays closed until the file is repaired`) }
  if (cmd === 'status') return done(JSON.stringify(l, null, 2))
  if (cmd === 'post' || cmd === 'merge') return fail(`${cmd}: the asset must be owner/repo#n`)
  if (namedProblem(asset)) return fail(namedProblem(asset))
  if (cmd !== 'record') return openRounds(cmd, l, rest, env, !role || GATE_ROLE.test(role) || /^designer$/i.test(role) ? null : `this session is a ${role.slice(0, 30)}`, (line, more, next) => { writeLedger(dir, next); return done(`${line}${more}\n${nextNote(next)}`) })
  const body = read(flag(rest, '--body-file') ?? ''), head = parseHeadline(body)
  if (!head) return fail(`record: --body-file <f> must start with the verdict headline, ${HEADLINE_FIRST}`)
  const judges = GATE_ROLE.test(role), { report, why, important: imp } = judges ? {} : decided(l, null, head.important, env), important = head.important || !!imp
  const round = head.round ?? lastRound(l) + 1, bad = scoreProblem(head, threshold(l.important || important)), late = roundProblem(l, round), same = l.rounds.find((r) => r.n === round)
  if (bad || late) return fail(bad ?? `record: ${late}`)
  if (same && same.score !== head.score) return fail(`record: round ${round} of ${asset} is already in the ledger with score ${same.score ?? 'none'}; a round is scored once (gate.md, Rounds). The next verdict is round ${round + 1}.`)
  const next = recordRound(l, { round, score: head.score, important })
  if (next.rounds.find((r) => r.n === round).pass) {
    if (!judges && report?.score !== head.score) return fail(`record: a pass counts from a gate role (Tester, Reviewer, Critic ...) or from a reviewer agent's report to this session: ${report ? `the report that decides says ${report.text ?? 'fail'}` : why}. A builder never passes its own work (gate.md, Rounds).`)
    const red = rowsProblem(body, env)
    if (red) return fail(red)
  }
  writeLedger(dir, next)
  notePosted(env, { ref: asset, round, head: null, whole: judges })
  return done(`recorded: ${asset} stands at round ${lastRound(next)}. ${nextNote(next)}`)
}

export function cli(argv, env = process.env, gh = GH(env)) {
  const [cmd, asset, ...rest] = argv
  if (!VERBS.includes(cmd) || !asset) return { code: 1, text: USAGE }
  const [, repo, n] = asset.toLowerCase().match(/^([\w.-]+\/[\w.-]+)#0*([1-9]\d*)$/) ?? []
  if (!repo || cmd === 'record') return named(cmd, asset, rest, env)
  if (cmd === 'merge' && finderProblem(noted('role', env))) return fail(finderProblem(noted('role', env)))
  try {
    const hub = pullRequest(gh, repo, n)
    if (cmd === 'post') return postVerdict(hub, read(flag(rest, '--body-file') ?? ''), env)
    if (cmd === 'merge') return mergePr(hub, rest, env)
    if (cmd !== 'status') return openRounds(cmd, hub.ledger(), rest, env, cmd === 'replan' ? judgeProblem(hub, env, /^designer$/i) : null, (line, more) => { const sent = JSON.parse(hub.send('POST', `issues/${n}/comments`, { body: `${signed(hub.ref, line)}${more}` })); return done(`${line}. ${sent.html_url ?? ''}`) })
    const { l, short, why } = standing(hub), r = l.rounds.at(-1)
    return done(`${short}\n${why ?? `${hub.ref}: round ${r.n} scored ${r.score} by ${r.by}, judged ${r.head.slice(0, 7)}, head ${hub.pr.head.sha.slice(0, 7)}.`}\n${nextNote(l)}`)
  } catch (e) { return fail(e.own ? `${cmd}: ${e.message}` : `${cmd}: GitHub did not answer in full (${ghText(e)}), so nothing counts and nothing is merged.`) }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  if (process.argv[2] === 'seen') { try { seen(JSON.parse(readFileSync(0, 'utf8'))) } catch { /* a note, never a reason to stop a call: without it a separate Reviewer thread still posts */ } }
  else {
    const { code, text } = cli(process.argv.slice(2))
    ;(code ? process.stderr : process.stdout).write(`${text}\n`)
    process.exitCode = code
  }
}

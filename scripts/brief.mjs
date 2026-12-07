#!/usr/bin/env node
// The thread brief generator (docs/templates/thread-brief.md): builds the brief block from a role, a kit and a size, reading the
// Roster and Kits from docs/TEAMS.md, so what it prints always passes team-guard. It refuses what the guard would refuse (an unknown
// role or kit, a role the kit does not allow) and names every field you did not give; it guesses none (operator SKILL.md, Grill first).
// Usage: node scripts/brief.mjs --role <Role> --kit <kit> --size <S|M|L> --item <M<n>|new> --plan <file or card> --acceptance <text> --threads <text> --prior-art <text>
//          --done <text> --stop <text> [--what <title words>] [--start <files>] [--skills <text>] [--sheet <path|n/a why>]
//          [--target-image <approval/ file | n/a why, Programmer only> --source <path or link>, both with a --sheet file] [--topic <checklist topic, Reviewer only>] [--tester <thread>] [--researcher <text>] [--gate <reviewer thread>] [--json]
//        node scripts/brief.mjs --lines   one line per Roster role: its kits, model and playbook (for the coordinator's index)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRIEF_FIELDS, CHECKLISTS, GATE_BUILDER_ROLES, GATE_LINE, TEMPLATE_HASHES, badRole, badTeam, badTopic, decide, topicOf, kitNames, needsLevelRole, needsSheetRole, rosterNames } from '../global/team-guard.mjs'
import { GATE_ROLES, roleOf } from '../global/rule-guard.mjs'
import { briefFileName, modelCell, modelFor as renderModelFor, renderBrief, roleLines as renderRoleLines, stub, tierOf } from '../global/card-render.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export class BriefError extends Error {}
const teamsText = () => readFileSync(join(root, 'docs/TEAMS.md'), 'utf8')
// The role, model and brief-file helpers live in global/card-render.mjs (the boot copy renders the same files); these wrappers read docs/TEAMS.md for the CLI and the tests.
export const modelFor = (role, size, teams = teamsText()) => renderModelFor(role, size, teams)
export const briefFile = (role, teams = teamsText()) => renderBrief(role, teams)
export { briefFileName }

export function buildBrief({ role, kit, size, item, plan, acceptance, threads, priorArt, done, stop, what, start, skills, sheet, targetImage, source, tester, researcher, gate, topic, preGate, level, checklists = readFileSync(join(root, CHECKLISTS), 'utf8'), teams = readFileSync(join(root, 'docs/TEAMS.md'), 'utf8') }) {
  const roles = rosterNames(teams)
  const kits = kitNames(teams)
  if (!roles.includes(role)) throw new BriefError(`Role: ${role} is no role in docs/TEAMS.md (Roster); valid: ${roles.join(', ')}`)
  if (!kits.includes(kit)) throw new BriefError(`Kit: ${kit} is no kit in docs/TEAMS.md (Kits); valid: ${kits.join(', ')}`)
  if (!['S', 'M', 'L'].includes(size)) throw new BriefError(`Size: ${size} is none of S, M, L`)
  const refused = badRole(stub(role, kit, size), teams) ?? badTeam(stub(role, kit, size), teams)
  if (refused) throw new BriefError(refused)
  if (topic !== undefined) topic = topicOf(`Topic: ${topic}`) // #917: `--topic none` means no topic, as in a relay
  const badTopicWhy = topic !== undefined && badTopic(`Role: ${role}\nTopic: ${topic}`, checklists)
  if (badTopicWhy) throw new BriefError(badTopicWhy)
  const info = roleOf(stub(role, kit, size), teams)
  const needsSheet = needsSheetRole(role) && /^(game|story)$/.test(kit)
  const needsLevel = needsLevelRole(role) && kit === 'game'
  const skillsLine = skills ?? (topic ? CHECKLISTS : info.path) // a Topic Reviewer works from its checklist, not the code playbook
  // A gate role's Prior art names the gate rules and the kit's checks (rule-guard briefCheck, GATE_PRIOR): written here, never by hand (CompanyXY 2026-11-12: two Reviewer threads blocked).
  const gateRole = GATE_ROLES.test(role)
  const prior = gateRole ? `.claude/skills/operator/gate.md and the ${kit} kit's checks (docs/TEAMS.md, Kits)${topic ? `; ${CHECKLISTS} (Topic: ${topic})` : ''}${priorArt ? `; ${priorArt}` : ' -> adapt, because the gate rules and checks already exist'}` : priorArt
  const builder = new RegExp(`^${GATE_BUILDER_ROLES}$`).test(role) && size !== 'S'
  const named = gate ?? `Reviewer · ${what}`
  const gateLine = builder ? `Gate: ${/^n\/a/i.test(named) || /\bbefore owner\b/.test(named) ? named : `${named} before owner`}` : null
  if (gateLine && !GATE_LINE.test(gateLine)) throw new BriefError('--gate names a Reviewer or Tester thread and ends "before owner" (given as --gate "Reviewer · <what> before owner"), or reads "n/a <why this slice has no owner-facing result>" with 10+ characters')
  const missing = Object.entries({ item, plan, acceptance, threads, 'prior-art': prior, done, stop, skills: skillsLine, ...(size === 'S' ? {} : { what }), ...(needsSheet ? { sheet } : {}), ...(needsLevel ? { level } : {}), ...(/^(Animator|Character TD)$/.test(role) ? { 'pre-gate': preGate } : {}), ...(role === 'Programmer' && size === 'L' ? { tester } : {}) })
    .filter(([, v]) => !v).map(([k]) => `--${k}`)
  // #702: a real sheet brings the target image and its source; a Programmer's `n/a <why>` target drops the source (the row of BRIEF_FIELDS decides what a target is).
  const look = needsSheet && sheet && !/^n\/a/i.test(sheet)
  const targetOk = look && targetImage && BRIEF_FIELDS.find((f) => f.key === 'Target image').ok(`Role: ${role}\nTarget image: ${targetImage}`)
  if (look && targetImage && !targetOk) throw new BriefError('--target-image names the approved image in an approval/ folder (reference/ for motion): a png, jpg, webp, gif, pdf, mp4 or webm; only a Programmer may give "n/a <why>" with 10+ characters')
  const noTarget = look && /^n\/a/i.test(targetImage ?? '')
  if (look && !targetImage) missing.push('--target-image')
  if (look && !noTarget && !source) missing.push('--source')
  if (needsSheet && /^n\/a/i.test(sheet ?? '') && !/^n\/a[ \t]+\S[^\n]{9,}$/i.test(sheet)) throw new BriefError('--sheet n/a needs a reason of 10+ characters after it (team-guard: Sheet: n/a <why this is no body, face or outfit job>)')
  if (missing.length) throw new BriefError(`missing, never guessed: ${missing.join(', ')}`)
  const tier = tierOf(info.row)
  if (!tier) throw new BriefError(`the Roster row of ${role} names no model tier ("${modelCell(info.row)}"); the model of this role is not the generator's to pick`)
  const model = modelFor(role, size, teams)
  const lines = [`Template: ${role} ${TEMPLATE_HASHES[0]}`, stub(role, kit, size), `Model: ${model}`, `Item: ${item}`, `Plan: ${plan}`, `Acceptance: ${acceptance}`, `Threads: ${threads}`, `Prior art: ${prior}`, `Skills: ${skillsLine}`,
    ...(needsSheet ? [`Sheet: ${sheet}`, ...(look ? [`Target image: ${targetImage}`, ...(noTarget ? [] : [`Source: ${source}`])] : [])] : []),
    ...(needsLevel ? [`Level: ${level}`] : []),
    ...(/^(Animator|Character TD)$/.test(role) ? [`Pre-gate: ${preGate}`] : []),
    ...(topic ? [`Topic: ${topic}`] : []), ...(gateLine ? [gateLine] : []), ...(researcher ? [`Researcher: ${researcher}`] : []), ...(role === 'Programmer' && size === 'L' ? [`Tester: ${tester}`] : []),
    `Done when: ${done}`, `Stop when: ${stop}`, `Start: read MEMORY.md first${start ? `, then ${start}` : ''}`]
  const out = { brief: lines.join('\n'), title: `${role} · ${what ?? item}`, model }
  // Belt and braces: what leaves here passes the guard, or it does not leave.
  const blocked = decide('mcp__hearthbot__start_thread', out, [], [], teams, checklists)
  if (blocked.block) throw new BriefError(`the generated brief fails team-guard: ${blocked.block}`)
  return out
}

export const roleLines = (teams = teamsText()) => renderRoleLines(teams)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (name) => {
    const i = args.indexOf(`--${name}`)
    if (i < 0) return undefined
    if (args[i + 1] === undefined || args[i + 1].startsWith('--')) { console.error(`brief: --${name} needs a value`); process.exit(2) }
    return args[i + 1]
  }
  if (args.includes('--lines')) { console.log(roleLines().join('\n')); process.exit(0) }
  try {
    const out = buildBrief({ role: flag('role'), kit: flag('kit'), size: flag('size'), item: flag('item'), plan: flag('plan'), acceptance: flag('acceptance'), threads: flag('threads'), priorArt: flag('prior-art'),
      done: flag('done'), stop: flag('stop'), what: flag('what'), start: flag('start'), skills: flag('skills'), sheet: flag('sheet'), targetImage: flag('target-image'), source: flag('source'),
      tester: flag('tester'), researcher: flag('researcher'), gate: flag('gate'), topic: flag('topic'), preGate: flag('pre-gate'), level: flag('level') })
    console.log(args.includes('--json') ? JSON.stringify(out) : out.brief)
  } catch (e) {
    if (!(e instanceof BriefError)) throw e
    console.error(`brief: ${e.message}`)
    process.exit(2)
  }
}

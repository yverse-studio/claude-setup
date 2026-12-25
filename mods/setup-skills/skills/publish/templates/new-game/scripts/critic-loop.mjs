// The builder's critic loop for a visible slice (game-3d/refs/critic-loop.md): keeps its ledger, runs the measured checks first, puts the filmed spot beside a
// real reference clip and writes the brief for a fresh critic. These rounds are the builder's own: not gate rounds, nothing here touches the gate's counter.
// Usage: node scripts/critic-loop.mjs round --spot <fixed spot> [--spot <new spot>] [--query "chapter=x"] [--ref <clip or picture>] [--url <url>] [--seconds 10] [--game test/game.mjs] [--dir .critic]
//        node scripts/critic-loop.mjs note --worst "<what the critic found>" [--fixed "<the one fix>"] [--done]   (after the critic, before the next round)
//        node scripts/critic-loop.mjs status
// Exit 0 round filmed and measured checks green (call the critic), 1 a measured check failed (fix that first, no critic), 2 could not look, 3 refused (cap, swapped spot, no note).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MAX_ROUNDS = 8 // the builder's cap; the gate's own limit is elsewhere and unchanged

// Pure: may this round start? `spots` are the spots of this round, the first one is the fixed spot.
export function mayStart(ledger, spots) {
  if (ledger.done) return { ok: false, says: 'the loop ended as done; use a new --dir for a new slice' }
  if (ledger.rounds.length >= MAX_ROUNDS) return { ok: false, says: `round ${MAX_ROUNDS + 1} refused: ${MAX_ROUNDS} rounds are the cap. Write the worst open gap into the PR body and go to the gate with it` }
  if (!spots.length) return { ok: false, says: 'name the spot with --spot' }
  if (ledger.fixed && spots[0] !== ledger.fixed) return { ok: false, says: `the fixed spot is "${ledger.fixed}" and every round replays it first; got "${spots[0]}"` }
  if (ledger.rounds.length && ledger.rounds.at(-1).worst === undefined) return { ok: false, says: 'the last round has no critic note yet: run `note --worst "..."` first' }
  return { ok: true }
}

export const nextLedger = (ledger, round) => ({ ...ledger, fixed: ledger.fixed ?? round.spots[0], rounds: [...ledger.rounds, round] })

export function briefText({ n, spots, ref, sheets, measured, ledger }) {
  const earlier = ledger.rounds.filter((r) => r.fix).map((r) => `- round ${r.n}: ${r.fix}`).join('\n') || '- none yet'
  return `# Critic brief, round ${n} of at most ${MAX_ROUNDS}

You are a fresh critic. You have not seen an earlier round and the builder is not here. These are not gate rounds and you give no score.

${ref ? `Control first: look at \`${ref.strip}\` against itself (the reference, nothing of ours). If you name any fault there, say so and stop: you are not trusted this round.` : 'No reference was given: say so first, because without a real clip your answer is a guess.'}

Then look at the pictures of ${spots.map((s) => `\`${s}\``).join(', ')} (the first is the fixed spot):
${sheets.map((s) => `- ${s}`).join('\n')}
${ref ? `Beside the reference \`${ref.strip}\` (a real clip of the same kind of motion, same number of pictures).` : ''}

Measured checks of this round (they ran first and are green; do not repeat them): ${measured}

Answer with ONE worst gap against the reference: what, in which pictures, how it differs from the reference, a number if there is one. If nothing is worse than the reference allows, say "nothing worse than the reference". No second gap, no rewrite.

Fixed so far (do not ask for these again):
${earlier}
`
}

// A real clip cut to `pics` pictures over the 1.4 s the people sheet shows, in one row; a picture is used as it is.
export function referenceStrip(ref, out, pics = 8) {
  if (/\.(jpe?g|png)$/i.test(ref)) return ref
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', ref, '-t', '1.4', '-vf', `fps=${pics}/1.4,scale=-2:180,tile=${pics}x1`, '-frames:v', '1', out])
  return out
}

const load = (dir) => (existsSync(join(dir, 'ledger.json')) ? JSON.parse(readFileSync(join(dir, 'ledger.json'), 'utf8')) : { fixed: null, rounds: [], done: false })
const save = (dir, l) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'ledger.json'), JSON.stringify(l, null, 1)) }

function parse(argv) {
  const a = { _: [], spots: [] }
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { a._.push(argv[i]); continue }
    const k = argv[i].slice(2)
    if (k === 'done') { a.done = true; continue }
    const v = argv[++i]
    if (k === 'spot') a.spots.push(v); else a[k] = v
  }
  return a
}

function main(argv) {
  const a = parse(argv), cmd = a._[0], dir = a.dir ?? '.critic', ledger = load(dir)
  if (cmd === 'status') {
    console.log(`critic-loop: ${ledger.rounds.length} of ${MAX_ROUNDS} rounds, fixed spot ${ledger.fixed ?? 'not set'}${ledger.done ? ', ended as done' : ''}`)
    for (const r of ledger.rounds) console.log(`  round ${r.n}: ${r.spots.join(', ')}; measured ${r.measured}; critic: ${r.worst ?? 'not asked yet'}${r.fix ? `; fix: ${r.fix}` : ''}`)
    return 0
  }
  if (cmd === 'note') {
    const last = ledger.rounds.at(-1)
    if (!last) { console.error('critic-loop: no round to note'); return 3 }
    last.worst = a.worst ?? 'nothing worse than the reference'
    if (a.fixed) last.fix = a.fixed
    if (a.done) ledger.done = true
    save(dir, ledger); console.log(`critic-loop: noted round ${last.n}${ledger.done ? '; loop ended as done (the gate still starts at round 1)' : ''}`)
    return 0
  }
  if (cmd !== 'round') { console.error('usage: critic-loop.mjs round|note|status (see the top of this file)'); return 3 }
  const may = mayStart(ledger, a.spots)
  if (!may.ok) { console.error(`critic-loop: ${may.says}`); return 3 }
  const n = ledger.rounds.length + 1, sheets = [], measured = [], base = join(dir, `r${n}`)
  let code = 0
  for (const spot of a.spots) { // measured checks first, the fixed spot first
    const out = join(base, spot), query = [a.query, `spot=${spot}`].filter(Boolean).join('&')
    const r = spawnSync('node', ['scripts/people-check.mjs', ...(a.url ? [a.url] : []), '--query', query, '--seconds', a.seconds ?? '10', '--game', a.game ?? 'test/game.mjs', '--out', out], { encoding: 'utf8' })
    process.stdout.write(r.stdout ?? ''); process.stderr.write(r.stderr ?? '')
    const looked = existsSync(join(out, 'people.json')) // a crash also exits 1: only a written report is a measured fault
    const verdict = r.status === 0 && looked ? 'green' : r.status === 1 && looked ? 'FAULT' : 'could not look'
    measured.push(`${spot}: ${verdict}`)
    if (verdict === 'could not look') code = 2; else if (verdict === 'FAULT' && code === 0) code = 1
    if (existsSync(join(out, 'people.jpg'))) sheets.push(join(out, 'people.jpg'))
  }
  mkdirSync(base, { recursive: true })
  const ref = a.ref ? { strip: referenceStrip(a.ref, join(base, 'reference.jpg')) } : null
  save(dir, nextLedger(ledger, { n, spots: a.spots, measured: measured.join('; '), ...(code ? { worst: 'measured check failed, no critic called' } : {}) }))
  if (code) { console.error(`critic-loop: round ${n}: ${measured.join('; ')}. Fix that and run the round again; no critic is called.`); return code }
  const brief = join(base, 'critic-brief.md')
  writeFileSync(brief, briefText({ n, spots: a.spots, ref, sheets, measured: measured.join('; '), ledger }))
  console.log(`critic-loop: round ${n} of at most ${MAX_ROUNDS}: measured checks green. Give ${brief} to a fresh critic, then \`note --worst "..."\`.`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2))

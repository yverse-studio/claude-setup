import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync as ls, readFileSync as rf, writeFileSync as wf } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
export const passMark = (r) => (/^(reviewer|tester|story-editor|playtester)$/.test(r) ? 3 : 2)
export const roleHash = (t) => createHash('sha256').update(t.split('## Lessons')[0]).digest('hex')
export function modelId(cell, models) {
  const t = cell.match(/Fable|Opus|Sonnet|Haiku/)?.[0]
  const id = t && models.match(new RegExp(`${t} \\((claude-[a-z0-9-]+)\\)`))?.[1]
  if (!id) throw new Error(`no Roster model in "${cell}"`)
  return id
}
export const rosterCell = (line, tier) => tier ?? line.split('|').at(-2)
export const roleText = (role, playbook, card) => (role === 'project-manager' ? `${playbook}\n\n${card().replace(/^.*\n/, '')}` : playbook)
export const modelsOf = (cell, t, id = modelId(cell, t)) => ({ id, model: id.slice(7), judge: modelId('Opus', t) })
export const buildArgs = ({ dir, model, judge, out, json, maxUsd = 3 }) => [
  'plugin', 'eval', dir, '--runs', '3', '--ablation', 'none', '--keep-temp', '--max-cost-usd', `${maxUsd}`, '--no-publish', '--trust-plugin', '--model', model,
  '--judge-model', judge, '--output-dir', out, '--json', json]
export const withRole = (text, task) => task.replace(/^(---\n[\s\S]*?\n---\n)?\s*/, (_, fm = '') => `${fm}<role>\n${text}\n</role>\n\n`)
export function pluginFiles(role, text, cases) {
  const f = { '.claude-plugin/plugin.json': '{"name":"roleeval"}' }
  for (const [c, { task, graders }] of Object.entries(cases)) {
    for (const [d, t] of [[c, withRole(text, task)], [`${c}.baseline`, task]]) {
      f[`evals/${d}/prompt.md`] = t
      for (const [n, g] of Object.entries(graders)) f[`evals/${d}/graders/${n}`] = g
    }
  }
  return f
}
export const parseArgs = (av) => ({ opt: (k) => (av.includes(k) ? av[av.indexOf(k) + 1] : undefined), pos: av.filter((a, i) => !a.startsWith('--') && !av[i - 1]?.startsWith('--')) })
export function saveRun({ out, json, save }) {
  if (!save) return
  cpSync(out, join(save, 'out'), { recursive: true })
  cpSync(json, join(save, 'r.json'))
  for (const c of JSON.parse(rf(json)).cases ?? []) for (const [arm, runs] of Object.entries(c.arms ?? {})) runs.forEach((r, i) => {
    try { mkdirSync(join(save, 'traces'), { recursive: true }); cpSync(r.tracePath, join(save, 'traces', `${c.name}-${arm}-${i + 1}.jsonl`)) } catch {}
  })
}
export function buildRow({ role, hash, model, date, open, result, prev }) {
  const cases = {}
  const run = (n) => result.cases.find((c) => c.name === n)?.arms?.with
  for (const { name } of result.cases.filter((c) => !c.name.endsWith('.baseline'))) {
    const w = run(name), b = run(`${name}.baseline`), n = (a) => a.filter((r) => r.passed).length
    if (result.partial || !w?.length || !b?.length || [...w, ...b].some((r) => r.error)) throw new Error('no row: partial, errored or empty arm')
    cases[name] = { role: n(w), baseline: n(b), runs: w.length }
  }
  const v = Object.values(cases)
  if (!v.length) throw new Error('no row: no cases')
  const needsRole = v.some((c) => c.role - c.baseline >= 2) ? 'yes' : v.every((c) => c.baseline >= c.role) ? 'no' : 'unclear'
  return { hash, model, claude: result.claudeVersion, date, pass: passMark(role), cases, needsRole, open, costUsd: result.costUsd, before: prev && (prev.before ?? prev) }
}
if (process.argv[1].endsWith('eval.mjs')) {
  const { opt, pos: [role, open = '-'] } = parseArgs(process.argv.slice(2)), root = join(import.meta.dirname, '..')
  const rd = (...p) => rf(join(root, ...p)) + '', teams = rd('docs/TEAMS.md')
  const line = teams.split('\n').find((l) => l.includes(`[\`${role}.md\`]`))
  const { id, model, judge } = modelsOf(rosterCell(line, opt('--model')), teams)
  const { buildCard } = await import('./coordinator-card.mjs')
  const text = roleText(role, rd('docs', line.match(/\]\(([^)]+)\)/)[1]), buildCard)
  const base = `evals/roles/${role}`, cases = {}
  for (const c of ls(join(root, base))) {
    const g = `${base}/${c}/graders`
    cases[c] = { task: rd(base, c, 'task.md'), graders: Object.fromEntries(ls(join(root, g)).map((n) => [n, rd(g, n)])) }
  }
  const tmp = mkdtempSync(join(tmpdir(), 're-')), json = join(tmp, 'r.json')
  for (const [p, c] of Object.entries(pluginFiles(role, text, cases))) {
    mkdirSync(dirname(join(tmp, p)), { recursive: true })
    wf(join(tmp, p), c)
  }
  spawnSync('claude', buildArgs({ dir: tmp, model: id, judge, out: join(tmp, 'out'), json, maxUsd: opt('--max-usd') }), { stdio: ['ignore', 'ignore', 'inherit'] })
  saveRun({ out: join(tmp, 'out'), json, save: opt('--save') })
  const file = join(root, 'config/role-evals.json')
  const ledger = JSON.parse(rf(file)), date = new Date().toJSON().slice(0, 10)
  const r = (ledger[role] = buildRow({ role, hash: roleHash(text), model, date, open, result: JSON.parse(rf(json)), prev: ledger[role] }))
  wf(file, JSON.stringify(ledger, null, 2))
  for (const [c, n] of Object.entries(r.cases)) console.log(`${role} ${c}: role ${n.role}/${n.runs} baseline ${n.baseline}/${n.runs}`)
  console.log(`needs role file: ${r.needsRole}; ${r.open}; ${r.costUsd.toFixed(2)}; ${json}`)
}

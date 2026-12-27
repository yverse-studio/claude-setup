#!/usr/bin/env node
// build-minutes: warns before the account's free build minutes run out. The free plan has 3,000 a month for all Workers together, and on
// 2026-12-27 they were gone with nobody warned (2,190 of the 2,599 minutes GitHub's check runs show came from one project). Cloudflare names
// no number, only whether the limit is reached, so this adds up how long every build of the month ran: production builds are in a Worker's own
// build list, builds of Previews only in each Preview's list. Run every 2 hours by .github/workflows/build-minutes.yml; from half of the
// minutes on it keeps one `build-minutes: ...` issue open here, and closes it when the new month starts.
// Cloudflare drops the builds of a deleted Preview (about 1,200 of vacation-game's December minutes), so each run keeps what it has seen in a
// ledger file (LEDGER, handed on as the artifact of the last green run). A Preview made and deleted between two runs is still missed, so the sum stays a minimum
// and the thresholds sit low. The repo is public, so only registered projects are named.
// Only reads Cloudflare; writes only this repo's issues. Reads CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, GITHUB_TOKEN, GITHUB_REPOSITORY, LEDGER.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redact } from './new-project.mjs'
import { BOT, readProjects } from './deploy-watch.mjs'

export const FREE_MINUTES = 3000
export const TITLE = 'build-minutes: '
const LEVELS = [[0.7, 'almost used up'], [0.5, 'half used']]
const OTHER = 'other Workers'
const BUILD_TIMEOUT = 20 // Cloudflare stops a build after 20 minutes, so one that never got an end counts no more
const PER_PAGE = 50
const MAX_PAGES = 100
const AT_ONCE = 4

// Minutes one build ran. A skipped or queued build never started, a running one counts until now.
export function ranMinutes(build, now = Date.now()) {
  const start = Date.parse(build.initializing_on || build.running_on)
  if (build.build_outcome === 'skipped' || Number.isNaN(start)) return 0
  const end = Date.parse(build.stopped_on)
  return Number.isNaN(end) ? Math.min(BUILD_TIMEOUT, Math.max(0, now - start) / 60000) : Math.max(0, end - start) / 60000
}

// Every page of a list; 404 means this Worker has no builds or no Previews. `enough(page)` ends the reading early.
async function all(cf, path, enough = () => false) {
  const out = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const part = await cf(`${path}?per_page=${PER_PAGE}&page=${page}`)
    out.push(...(part || []))
    if (!part || part.length < PER_PAGE || enough(part)) return out
  }
  throw new Error(`${path}: more than ${MAX_PAGES} pages`)
}

async function eachOf(list, run) {
  const queue = [...list]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await run(queue.shift()) }))
}

// The ledger of the last run: { month, builds: { <hash of the uuid>: [name, main?, minutes] } }. Another month, no file or a broken one starts empty.
// Its names reach a public issue the coordinator reads, so only registered ones pass and a malformed entry is dropped.
export function readLedger(text, month, names) {
  try {
    const old = JSON.parse(text)
    if (old.month !== month) return {}
    return Object.fromEntries(Object.entries(old.builds)
      .filter(([, e]) => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'boolean' && Number.isFinite(e[2]) && e[2] >= 0)
      .map(([key, [name, isMain, minutes]]) => [key, [names.includes(name) ? name : OTHER, isMain, minutes]]))
  } catch {
    return {}
  }
}

// { month, reached, rows: [{ name, builds, main, previews }], used, unread, ledger } for the UTC month of `now`. `cf(path)` answers the result, null on
// a 404; `ledger` is the text of the last run's ledger file.
export async function measure(cf, names, now = Date.now(), ledger = '', log = () => {}) {
  const month = new Date(now).toISOString().slice(0, 7)
  const old = (page) => page.every((b) => String(b.created_on).slice(0, 7) < month)
  const reached = (await cf('/builds/account/limits'))?.has_reached_build_minutes_limit ?? null
  const builds = readLedger(ledger, month, names)
  const seen = new Set()
  let lists = 0
  let unread = 0
  let noPreviews = 0
  const read = (path, enough) => {
    lists++
    return all(cf, path, enough).catch((err) => { unread++; if (path.endsWith('/previews')) noPreviews++; log(`[build-minutes] not read: ${redact(err.message)}`); return [] })
  }
  const add = async (worker, kind, path) => {
    for (const b of await read(path, old)) {
      if (seen.has(b.build_uuid) || !String(b.created_on).startsWith(month)) continue
      seen.add(b.build_uuid)
      const name = names.includes(worker.name) ? worker.name : OTHER
      // a Worker with one trigger for all branches has its preview builds in its own list, so the branch decides there
      const isMain = kind === 'worker' && ['main', 'master'].includes(b.build_trigger_metadata?.branch)
      builds[createHash('sha256').update(String(b.build_uuid)).digest('hex').slice(0, 16)] = [name, isMain, ranMinutes(b, now)]
    }
  }
  const workers = await all(cf, '/workers/workers')
  await eachOf(workers, async (w) => {
    await add(w, 'worker', `/builds/workers/${w.id}/builds`)
    for (const p of await read(`/builds/workers/${w.id}/previews`)) await add(w, 'preview', `/builds/workers/${w.id}/previews/${p.preview_id}/builds`)
  })
  // The Previews hold most of the minutes, so a run that can list none of them is as blind as one that reads nothing.
  if (unread * 2 > lists || (workers.length && noPreviews === workers.length)) throw new Error(`${unread} of ${lists} build lists could not be read`)
  const rows = new Map()
  for (const [name, isMain, minutes] of Object.values(builds)) {
    const row = rows.get(name) || { name, builds: 0, main: 0, previews: 0 }
    row.builds++
    row[isMain ? 'main' : 'previews'] += minutes
    rows.set(name, row)
  }
  const sorted = [...rows.values()].sort((a, b) => b.main + b.previews - a.main - a.previews)
  return { month, reached, rows: sorted, used: sorted.reduce((sum, r) => sum + r.main + r.previews, 0), unread, ledger: JSON.stringify({ month, builds }) }
}

export function level({ reached, used }) {
  if (reached === true) return 'used up'
  return LEVELS.find(([share]) => used >= share * FREE_MINUTES)?.[1] ?? null
}

export function report({ month, reached, rows, used, unread }) {
  return [
    `${month}: at least ${Math.round(used)} of ${FREE_MINUTES} free build minutes ran${reached === true ? ', and Cloudflare says they are USED UP' : reached === null ? ' (Cloudflare did not say whether the limit is reached)' : ''}.`,
    '',
    '| Project | Builds | Minutes main | Minutes previews |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.name} | ${r.builds} | ${Math.round(r.main)} | ${Math.round(r.previews)} |`),
    ...(unread ? ['', `${unread} build lists could not be read, so the real sum is higher.`] : []),
  ].join('\n')
}

// One open issue at a time, found by its title and only when this workflow opened it (deploy-watch does the same). A new level renames it and comments.
export async function keepIssue(gh, self, found) {
  const open = (await gh(`repos/${self}/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`))
    .find((i) => !i.pull_request && i.user?.login === BOT && i.title.startsWith(TITLE))
  const now = level(found)
  const rank = (l) => ['half used', 'almost used up', 'used up'].findIndex((name) => name === l)
  // Within a month the minutes only grow: a lower sum (a lost ledger) calls no warning off. Only "used up" is Cloudflare's own word, so its no ends it.
  const said = open?.title.endsWith(`(${found.month})`) ? open.title.slice(TITLE.length).replace(/ \(.*$/, '') : null
  const takenBack = said === 'used up' && found.reached === false
  if (said && !takenBack && rank(now) <= rank(said)) return `#${open.number} already says so`
  if (!now) {
    if (!open) return 'nothing to do'
    await gh(`repos/${self}/issues/${open.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' })
    return `closed #${open.number}`
  }
  const title = `${TITLE}${now} (${found.month})`
  const body = `${report(found)}\n\nWhat to do at each level: \`.claude/skills/operator/templates/loop/routine.md\`, step 8. This issue closes by itself in the new month. Opened by \`.github/workflows/build-minutes.yml\` (\`scripts/build-minutes.mjs\`).`
  if (!open) return `opened #${(await gh(`repos/${self}/issues`, 'POST', { title, body })).number}`
  await gh(`repos/${self}/issues/${open.number}`, 'PATCH', { title, body })
  await gh(`repos/${self}/issues/${open.number}/comments`, 'POST', { body: `Now ${now}.\n\n${report(found)}` })
  return `#${open.number} now says ${now}`
}

async function main() {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_TOKEN: github, GITHUB_REPOSITORY: self } = process.env
  if (!token || !account || !github || !self) throw new Error('CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, GITHUB_TOKEN and GITHUB_REPOSITORY are required')
  const cf = async (path) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`Cloudflare ${path}: ${res.status}`)
    return (await res.json()).result
  }
  const gh = async (path, method = 'GET', body) => {
    const res = await fetch(`https://api.github.com/${path}`, {
      method,
      headers: { authorization: `Bearer ${github}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      body: body && JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status}`)
    return res.json()
  }
  const file = process.env.LEDGER
  let ledger = ''
  try { ledger = readFileSync(file, 'utf8') } catch { console.log('[build-minutes] no ledger of an earlier run: builds of already deleted Previews are missing') }
  const found = await measure(cf, readProjects().map((p) => p.name), Date.now(), ledger, console.log)
  if (file) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, found.ledger) }
  console.log(report(found))
  console.log(`[build-minutes] issue: ${await keepIssue(gh, self, found)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((err) => { console.error(`[build-minutes] ${redact(err.message)}`); process.exit(1) })

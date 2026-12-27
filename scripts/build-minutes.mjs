#!/usr/bin/env node
// build-minutes: warns before the account's free build minutes run out. The free plan has 3,000 a month for all Workers together, and on
// 2026-12-27 they were gone with nobody warned (2,190 of the 2,599 minutes GitHub's check runs show came from one project). Cloudflare names
// no number, only whether the limit is reached, so this adds up how long every build of the month ran: production builds are in a Worker's own
// build list, builds of Previews only in each Preview's list. Run every 6 hours by .github/workflows/build-minutes.yml; from half of the
// minutes on it keeps one `build-minutes: ...` issue open here, and closes it when the new month starts.
// The sum is a minimum: Cloudflare drops the builds of a deleted Preview. The repo is public, so only registered projects are named.
// Only reads Cloudflare; writes only this repo's issues. Reads CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, GITHUB_TOKEN, GITHUB_REPOSITORY.
import { fileURLToPath } from 'node:url'
import { redact } from './new-project.mjs'
import { BOT, readProjects } from './deploy-watch.mjs'

export const FREE_MINUTES = 3000
export const TITLE = 'build-minutes: '
const LEVELS = [[0.8, 'almost used up'], [0.5, 'half used']]
const PER_PAGE = 50
const MAX_PAGES = 100
const AT_ONCE = 4

// Minutes one build ran. A skipped or queued build never started, a running one counts until now.
export function ranMinutes(build, now = Date.now()) {
  const start = Date.parse(build.initializing_on || build.running_on)
  if (build.build_outcome === 'skipped' || Number.isNaN(start)) return 0
  const end = Date.parse(build.stopped_on)
  return Math.max(0, (Number.isNaN(end) ? now : end) - start) / 60000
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

// { reached, rows: [{ name, builds, main, previews }], used, unread } for the UTC month of `now`. `cf(path)` answers the result, null on a 404.
export async function measure(cf, names, now = Date.now()) {
  const month = new Date(now).toISOString().slice(0, 7)
  const old = (page) => page.every((b) => String(b.created_on).slice(0, 7) < month)
  const reached = (await cf('/builds/account/limits'))?.has_reached_build_minutes_limit ?? null
  const rows = new Map()
  const seen = new Set()
  let unread = 0
  const add = async (worker, kind, path) => {
    const builds = await all(cf, path, old).catch(() => { unread++; return [] })
    for (const b of builds) {
      if (seen.has(b.build_uuid) || !String(b.created_on).startsWith(month)) continue
      seen.add(b.build_uuid)
      const name = names.includes(worker.name) ? worker.name : 'other Workers'
      const row = rows.get(name) || { name, builds: 0, main: 0, previews: 0 }
      // a Worker with one trigger for all branches has its preview builds in its own list, so the branch decides there
      const isMain = kind === 'worker' && ['main', 'master'].includes(b.build_trigger_metadata?.branch)
      row.builds++
      row[isMain ? 'main' : 'previews'] += ranMinutes(b, now)
      rows.set(name, row)
    }
  }
  const workers = await all(cf, '/workers/workers')
  await eachOf(workers, async (w) => {
    await add(w, 'worker', `/builds/workers/${w.id}/builds`)
    const previews = await all(cf, `/builds/workers/${w.id}/previews`).catch(() => { unread++; return [] })
    for (const p of previews) await add(w, 'preview', `/builds/workers/${w.id}/previews/${p.preview_id}/builds`)
  })
  const sorted = [...rows.values()].sort((a, b) => b.main + b.previews - a.main - a.previews)
  return { month, reached, rows: sorted, used: sorted.reduce((sum, r) => sum + r.main + r.previews, 0), unread }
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

const NEXT = {
  'half used': 'Next: only pushes that a gate waits for, one per fix round; name the project with the most minutes to the coordinator.',
  'almost used up': 'Next: the coordinator holds every push that can wait until the 1st and keeps the rest for merges to main.',
  'used up': 'Next: no build runs until the 1st, neither for a push nor for a merge. Work goes on locally; nothing merges that has to be live before then.',
}

// One open issue at a time, found by its title and only when this workflow opened it (deploy-watch does the same). A new level renames it and comments.
export async function keepIssue(gh, self, found) {
  const open = (await gh(`repos/${self}/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`))
    .find((i) => !i.pull_request && i.user?.login === BOT && i.title.startsWith(TITLE))
  const now = level(found)
  const rank = (l) => ['half used', 'almost used up', 'used up'].findIndex((name) => name === l)
  // Within a month the minutes only grow. A lower sum means a list was not read or a Preview was deleted, no reason to call the warning off.
  const said = open?.title.endsWith(`(${found.month})`) ? open.title.slice(TITLE.length).replace(/ \(.*$/, '') : null
  if (said && rank(now) <= rank(said)) return `#${open.number} already says so`
  if (!now) {
    if (!open) return 'nothing to do'
    await gh(`repos/${self}/issues/${open.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' })
    return `closed #${open.number}`
  }
  const title = `${TITLE}${now} (${found.month})`
  const body = `${report(found)}\n\n${NEXT[now]}\n\nThis issue closes by itself in the new month. Opened by \`.github/workflows/build-minutes.yml\` (\`scripts/build-minutes.mjs\`).`
  if (!open) return `opened #${(await gh(`repos/${self}/issues`, 'POST', { title, body })).number}`
  await gh(`repos/${self}/issues/${open.number}`, 'PATCH', { title, body })
  await gh(`repos/${self}/issues/${open.number}/comments`, 'POST', { body: `Now ${now}.\n\n${report(found)}\n\n${NEXT[now]}` })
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
  const found = await measure(cf, readProjects().map((p) => p.name))
  console.log(report(found))
  console.log(`[build-minutes] issue: ${await keepIssue(gh, self, found)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((err) => { console.error(`[build-minutes] ${redact(err.message)}`); process.exit(1) })

#!/usr/bin/env node
// new-project: a repo in the org, its D1 databases, the Worker, the Workers Builds connection
// and the first build, from one GitHub Actions run (.github/workflows/new-project.yml).
// Every step is skipped when the thing already exists, so a re-run finishes what a failed run left.
// Reads: CLOUDFLARE_API_TOKEN (user token: Workers Builds Configuration Edit, Workers Scripts Edit,
// D1 Edit, Account Settings Read), CLOUDFLARE_ACCOUNT_ID, PROJECTS_GITHUB_TOKEN (fine-grained, the
// org only: Administration, Contents, Workflows), BUILD_TOKEN_NAME (optional: which Workers Builds
// token deploys; default: the first one), and the project: `projects/<name>.json` (on main, or on
// the pushed branch `new/<name>`, where only d1, org and kind count; the workflow runs main's code
// and takes only that json from the branch), else NAME, ORG, D1 from a workflow_dispatch. The json: `{ "name", "d1", "org" }` and, for
// an existing repo, `"repo"` (its GitHub name; production builds its default branch), `"build"`,
// `"deploy"`, `"preview"` (Workers Builds commands) and `"secret": false` (no BETTER_AUTH_SECRET,
// e.g. a static site), `"kind": "game"` (a static Vite + three.js game, no D1), `"kind": "repo"` (a private repo with a README only: no Worker, D1 or scaffold, for code that is not a web page, e.g. a Ren'Py game), `"kv": ["CACHE"]` (a KV namespace `<name>-CACHE` and `<name>-CACHE-preview` per binding, ids in the log).
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, appendFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUILD_TOKEN_NAME = 'claude-setup-builds'
export const MARKER = 'made by claude-setup new-project'
// Every Worker this script makes carries this tag; a Worker of the project's name without it (or
// without the id `"worker"` in the registry on main pins) was made by someone else and is never adopted.
export const WORKER_TAG = 'claude-setup-new-project'
const TEMPLATE = new URL('../mods/setup-skills/skills/publish/templates/new-project/', import.meta.url)
const GAME_TEMPLATE = new URL('../mods/setup-skills/skills/publish/templates/new-game/', import.meta.url) // laid over TEMPLATE for kind "game"
const MODS = new URL('../mods/', import.meta.url) // #881: the own skills' one home
// Role checks copied into scripts/ so the project's own CI runs them (scripts/project-checks.mjs picks by changed files); each stays in its skill, one home.
const CHECK_SCRIPTS = ['setup-skills/skills/ui-review/scripts/design-check.mjs', 'setup-skills/skills/ui-review/scripts/copy-check.mjs', 'setup-skills/skills/market/scripts/analytics-check.mjs']
const GAME_CHECK_SCRIPTS = ['setup-domains/skills/game-3d/scripts/gdd-check.mjs', 'setup-domains/skills/game-3d/scripts/audio-check.mjs']
const BUILD_ID_SCRIPT = new URL('./build-id.mjs', import.meta.url) // the build id algorithm, one home (build-check.mjs imports the same file)
const BUILD = 'npm run check && npm run build'
const BUILD_WAIT_MS = 10 * 60 * 1000
const POLL_MS = 15 * 1000

// The registry on main (`projects/<name>.json`, reviewed through the gate) may set every key; a
// pushed branch's json (`incoming/projects/<name>.json`) only d1 and org (the branch names it), so no unreviewed
// push can point a build at another repo, branch or command.
export function projectFromBranch(branch, readJson) {
  if (!branch?.startsWith('new/')) return null
  const name = branch.slice('new/'.length)
  const registered = readJson(`projects/${name}.json`)
  if (registered) return projectConfig(name, registered)
  const { d1, org, kind } = readJson(`incoming/projects/${name}.json`) || {}
  return projectConfig(name, { d1: kind === 'game' ? false : d1, org, kind }) // a pushed branch never opts a game into a database
}

// A branch name from GitHub, checked before it reaches Cloudflare.
export function validBranch(branch) {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(branch) && !branch.includes('..')
}

export const ORG = 'yverse-studio'

// One project's settings with defaults. A `repo` key marks an existing repo (like MyPage): it must
// already exist in the org, nothing is created or pushed there, production builds its GitHub
// default branch, and a same-name Worker is adopted only if it carries the new-project tag or is pinned by id. Without it the repo is new and
// shares the Worker's name. Build commands are the day-zero site's unless the json names its own.
export function projectConfig(name, cfg = {}) {
  const kind = ['game', 'repo'].includes(cfg.kind) ? cfg.kind : 'site'
  const d1 = kind === 'site' ? cfg.d1 !== false : kind === 'game' && cfg.d1 === true // a game is static unless the reviewed registry says "d1": true
  const defaults = buildCommands(d1)
  return {
    name: cfg.name || name,
    d1,
    kind,
    org: cfg.org || ORG,
    repo: cfg.repo || cfg.name || name,
    existing: Boolean(cfg.repo),
    worker: /^[0-9a-f]{32}$/.test(cfg.worker || '') ? cfg.worker : null, // a Worker made before WORKER_TAG, pinned by id
    secret: kind === 'site' && cfg.secret !== false, // a game has no login
    kv: (Array.isArray(cfg.kv) ? cfg.kv : []).filter((b) => /^[A-Z][A-Z0-9_]{0,40}$/.test(b)),
    commands: {
      production: { build_command: cfg.build || defaults.production.build_command, deploy_command: cfg.deploy || defaults.production.deploy_command },
      previews: { build_command: cfg.build || defaults.previews.build_command, deploy_command: cfg.preview || defaults.previews.deploy_command },
    },
  }
}

export function validRepo(repo) {
  return /^[A-Za-z0-9._-]{1,100}$/.test(repo) && !repo.startsWith('.')
}

export function validName(name) {
  return /^[a-z0-9][a-z0-9-]{1,62}$/.test(name)
}

export function wranglerConfig({ name, d1, liveId, previewId, kind }) {
  const base = {
    $schema: 'node_modules/wrangler/config-schema.json',
    name,
    main: 'src/index.js',
    compatibility_date: '2025-09-01',
    workers_dev: true,
    preview_urls: true,
    observability: { enabled: true },
    previews: {},
  }
  const game = { ...base, assets: { directory: './dist', binding: 'ASSETS', run_worker_first: ['/api/*'] } }
  if (kind === 'game' && !d1) return game
  if (!d1) return base
  return {
    ...(kind === 'game' ? game : base),
    d1_databases: [{ binding: 'DB', database_name: name, migrations_dir: 'migrations', database_id: liveId, preview_database_id: previewId }],
    previews: { d1_databases: [{ binding: 'DB', database_name: `${name}-preview`, migrations_dir: 'migrations', database_id: previewId }] },
  }
}

const GAME_PACKAGE = {
  scripts: { dev: 'vite', test: 'vitest run', check: 'tsc && node --test test/*.test.mjs && vitest run', build: 'node scripts/build.mjs && vite build && node scripts/build-id.mjs dist --write dist/build-id.txt', play: 'node scripts/play.mjs', shots: 'node scripts/shots.mjs', phone: 'node scripts/phone.mjs', people: 'node scripts/people-check.mjs', critic: 'node scripts/critic-loop.mjs' },
  dependencies: { three: '^0.186.1' },
  devDependencies: { '@types/three': '^0.186.0', 'playwright-core': '^1.64.1', typescript: '^5.9.3', vite: '^8.3.4', vitest: '^5.0.5' },
}

export function packageJson({ name, d1, kind }) {
  const deploy = d1
    ? 'wrangler d1 migrations apply DB --remote && wrangler deploy && (wrangler d1 migrations apply DB --remote --preview || echo "Live is deployed, but the preview database was not migrated")'
    : 'wrangler deploy'
  const deployPreview = d1 ? 'wrangler d1 migrations apply DB --remote --preview && wrangler preview' : 'wrangler preview'
  const game = kind === 'game' ? GAME_PACKAGE : {}
  return {
    name,
    private: true,
    type: 'module',
    claudeSetup: { kind: kind === 'game' ? 'game' : 'site' }, // read by scripts/project-checks.mjs: the kind is declared, never inferred
    engines: { node: '>=24' },
    scripts: {
      dev: 'npm run build && wrangler dev',
      test: 'node --test',
      check: 'npm test',
      build: 'node scripts/build.mjs',
      verify: 'npm run check && npm run build',
      journey: 'node scripts/journey.mjs',
      deploy,
      'deploy:preview': deployPreview,
      ...game.scripts,
    },
    ...(game.dependencies && { dependencies: game.dependencies }),
    devDependencies: { wrangler: '^4.147.0', playwright: '^1.64.1', ...game.devDependencies },
  }
}

export function buildCommands(d1) {
  return {
    production: { build_command: BUILD, deploy_command: d1 ? 'npm run deploy' : 'npx wrangler deploy' },
    previews: { build_command: BUILD, deploy_command: d1 ? 'npm run deploy:preview' : 'npx wrangler preview' },
  }
}

export function writeScaffold(dir, { name, d1, liveId, previewId, kind, org = ORG, repo = name }) {
  cpSync(TEMPLATE, dir, { recursive: true })
  if (kind === 'game') cpSync(GAME_TEMPLATE, dir, { recursive: true, force: true })
  for (const script of [...CHECK_SCRIPTS, ...(kind === 'game' ? GAME_CHECK_SCRIPTS : [])]) cpSync(new URL(script, MODS), join(dir, 'scripts', basename(script)))
  if (kind === 'game') cpSync(BUILD_ID_SCRIPT, join(dir, 'scripts/build-id.mjs'))
  if (!d1) rmSync(join(dir, 'migrations'), { recursive: true, force: true })
  for (const file of ['README.md', 'CLAUDE.md', 'src/index.js', '.github/workflows/live.yml', '.github/workflows/journey.yml', ...(kind === 'game' ? ['index.html', 'design/DESIGN.md'] : [])]) {
    const path = join(dir, file)
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('__NAME__', name).replaceAll('__REPO__', `${org}/${repo}`))
  }
  writeFileSync(join(dir, 'wrangler.jsonc'), JSON.stringify(wranglerConfig({ name, d1, liveId, previewId, kind }), null, 2) + '\n')
  writeFileSync(join(dir, 'package.json'), JSON.stringify(packageJson({ name, d1, kind }), null, 2) + '\n')
}

function env(key, required = true) {
  const value = process.env[key]
  if (!value && required) throw new Error(`${key} is not set (claude-setup → Settings → Secrets and variables → Actions)`)
  return value
}

async function api(base, token, path, init = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'claude-setup new-project', ...(init.headers || {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: res.status, ok: res.ok, json, text }
}

// Hides anything secret-like in an API body before it reaches a log: values of keys named
// token/secret/key/password/authorization/hook/uuid/id, every uuid or 32-hex id, and long
// dash-free strings (tokens, hashes). A deploy hook id alone starts builds, so ids count.
export function redact(text) {
  return String(text ?? '')
    .replace(/("(?:[^"]*(?:token|secret|key|password|authorization|hook|uuid)[^"]*|id)"\s*:\s*)"[^"]*"/gi, '$1"***"')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}/gi, '***')
    .replace(/[A-Za-z0-9_=+/.]{40,}/g, '***')
}

// One line that says what an API call really answered, safe to print in a public log.
export function describe(r) {
  const keys = (o) => (o && typeof o === 'object' ? (Array.isArray(o) ? `array(${o.length})` : Object.keys(o).join(',') || '{}') : String(o))
  return `${r.status} keys=[${keys(r.json)}] result=[${keys(r.json?.result)}] body=${JSON.stringify(redact(r.text).slice(0, 300))}`
}

function cfClient(token, account) {
  const base = 'https://api.cloudflare.com/client/v4'
  return async (path, init) => {
    const r = await api(base, token, `/accounts/${account}${path}`, init)
    if (path.startsWith('/builds/')) log('api', `${init?.method || 'GET'} ${path.replace(/\/deploy_hooks\/[^/]+/, '/deploy_hooks/<hook>')} → ${describe(r)}`)
    if (!r.ok && r.status !== 404) throw new Error(`Cloudflare ${init?.method || 'GET'} ${path}: ${r.status} ${redact(r.text).slice(0, 400)}`)
    return r
  }
}

function ghClient(token) {
  return async (path, init) => api('https://api.github.com', token, path, init)
}

function log(step, detail) { console.log(`[new-project] ${step}: ${detail}`) }

export async function ensureRepo(gh, org, name) {
  let repo
  const existing = await gh(`/repos/${org}/${name}`)
  if (existing.ok) { log('repo', `exists ${existing.json.html_url}`); repo = existing.json }
  else {
    const created = await gh(`/orgs/${org}/repos`, { method: 'POST', body: { name, private: true, auto_init: false, description: MARKER } })
    if (!created.ok) throw new Error(`GitHub create repo: ${created.status} ${created.text.slice(0, 300)}`)
    log('repo', `created ${created.json.html_url}`)
    repo = created.json
  }
  // A private repo's Actions minutes cost money after the free part (publish skill: Actions off).
  // Runs on every private repo that reaches here, so a rerun after a refused call repairs it.
  if (repo.private !== false) {
    const off = await gh(`/repos/${org}/${name}/actions/permissions`, { method: 'PUT', body: { enabled: false } })
    if (!off.ok) throw new Error(`GitHub switch Actions off for ${org}/${name}: ${off.status} ${off.text?.slice(0, 300)}. Run again: the repo exists and the next run retries this step.`)
    log('repo', 'Actions switched off (private repo, no paid minutes)')
  }
  return repo
}

// A repo made outside the workflow, seen without the GitHub API. Its numeric ids (repo_id, owner_id
// workflow inputs, looked up with `gh api -X GET search/repositories`) make Cloudflare's "numeric ids"
// form real; without them that form would repeat the names. Run 41 (2026-11-10, vacation-game) sent
// the names twice and got 8000008 six times.
export function tokenFreeRepo(org, name, { repoId, ownerId } = {}) {
  return { html_url: `https://github.com/${org}/${name}`, id: repoId || name, owner: { id: ownerId || org }, default_branch: 'main' }
}

async function repoIsEmpty(gh, org, name) {
  const r = await gh(`/repos/${org}/${name}/commits?per_page=1`)
  return r.status === 409 || (r.ok && Array.isArray(r.json) && r.json.length === 0)
}

async function ensureD1(cf, name) {
  const list = await cf(`/d1/database?name=${encodeURIComponent(name)}&per_page=100`)
  const found = (list.json?.result || []).find((d) => d.name === name)
  if (found) { log('d1', `exists ${name} ${found.uuid}`); return found.uuid }
  const created = await cf('/d1/database', { method: 'POST', body: { name, jurisdiction: 'eu' } })
  log('d1', `created ${name} ${created.json.result.uuid} (eu)`)
  return created.json.result.uuid
}

// One KV namespace per binding, titled `<name>-<BINDING>`; the ids go in the log for the app's wrangler.jsonc.
async function ensureKv(cf, name, binding) {
  const title = `${name}-${binding}`
  const list = await cf('/storage/kv/namespaces?per_page=100')
  const found = (list.json?.result || []).find((n) => n.title === title)
  if (found) { log('kv', `exists ${title} ${found.id}`); return found.id }
  const created = await cf('/storage/kv/namespaces', { method: 'POST', body: { title } })
  log('kv', `created ${title} ${created.json.result.id}`)
  return created.json.result.id
}

export function workerIsOurs(worker, pinnedId) {
  return (worker.tags || []).includes(WORKER_TAG) || (Boolean(pinnedId) && worker.id === pinnedId)
}

export async function ensureWorker(cf, name, previewSecret, { adopt, provenOnly, pinnedId }) {
  let page = 1
  for (;;) {
    const r = await cf(`/workers/workers?per_page=100&page=${page}`)
    const hit = (r.json?.result || []).find((w) => w.name === name)
    if (hit && !adopt && !workerIsOurs(hit, pinnedId)) throw new Error(`a Worker named ${name} already exists but the repo is new: pick another name (a re-run adopts a Worker only when its repo exists, or when the Worker carries the new-project tag or is pinned in projects/${name}.json; this Worker's id is ${hit.id}, tags [${(hit.tags || []).join(',')}])`)
    if (hit && provenOnly && !workerIsOurs(hit, pinnedId)) throw new Error(`a Worker named ${name} exists but was not made by new-project (no ${WORKER_TAG} tag, and projects/${name}.json on main pins no "worker" id): pick another name, or pin its id there through the gate once you know it is ours`)
    if (hit) { log('worker', `exists ${name} ${hit.id}`); return hit }
    if ((r.json?.result || []).length < 100) break
    page += 1
  }
  const created = await cf('/workers/workers', {
    method: 'POST',
    body: {
      name,
      tags: [WORKER_TAG],
      observability: { enabled: true },
      subdomain: { enabled: true, previews_enabled: true },
      previews_base_config: { env: { BETTER_AUTH_SECRET: { type: 'secret_text', text: previewSecret } } },
    },
  })
  log('worker', `created ${name} ${created.json.result.id} (to pin it later: "worker": "${created.json.result.id}" in projects/${name}.json)`)
  return created.json.result
}

async function registerBuildToken(cf, buildToken) {
  // First project in a fresh account: no build token exists yet. CLOUDFLARE_BUILD_TOKEN is a
  // second, narrower user token (Workers Scripts Edit, D1 Edit) that builds deploy with.
  const verify = await api('https://api.cloudflare.com/client/v4', buildToken, '/user/tokens/verify')
  if (!verify.ok) throw new Error(`CLOUDFLARE_BUILD_TOKEN is not a valid token: ${verify.status}`)
  const created = await cf('/builds/tokens', { method: 'POST', body: { build_token_name: BUILD_TOKEN_NAME, build_token_secret: buildToken, cloudflare_token_id: verify.json.result.id } })
  log('build token', `registered ${BUILD_TOKEN_NAME} ${created.json.result.build_token_uuid}`)
  return created.json.result.build_token_uuid
}

export async function pickBuildToken(cf, preferredName, newToken) {
  // Never registers the setup token as a build token: every pushed branch of every project
  // would then build with Workers Builds Configuration Edit and D1 create rights. Builds use
  // the token this script registers (claude-setup-builds, Workers Scripts + D1 Edit), or the one
  // BUILD_TOKEN_NAME names. A second token in the account (one made in the dashboard) no longer
  // stops the run: ux-proof, 2026-10-10.
  const list = await cf('/builds/tokens')
  const tokens = list.json?.result || []
  const name = preferredName || BUILD_TOKEN_NAME
  const pick = tokens.find((t) => t.build_token_name === name) || (!preferredName && tokens.length === 1 ? tokens[0] : null)
  if (!pick && newToken && name === BUILD_TOKEN_NAME) return registerBuildToken(cf, newToken)
  if (!pick && tokens.length > 1) throw new Error(`${tokens.length} build tokens exist and none is named "${name}": set the variable BUILD_TOKEN_NAME to the one builds should deploy with`)
  if (!pick) throw new Error(`no build token${preferredName ? ` named "${preferredName}"` : ''}: set the secret CLOUDFLARE_BUILD_TOKEN once (publish skill, §A new project)`)
  log('build token', `${pick.build_token_name} ${pick.build_token_uuid}`)
  return pick.build_token_uuid
}

const CONNECT_TRIES = 6
const CONNECT_WAIT_MS = 20 * 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errorsOf = (r) => (r.json?.errors || []).map((e) => `${e.code} ${redact(e.message)}`).join('; ') || `status ${r.status}`

// The git identifiers Workers Builds may want. The script sent GitHub's numeric ids; the schema's
// examples name the account and repo ("cloudflare", "workers-sdk"). Both are tried, the accepted
// one goes into the build configuration.
export function repoIdForms(repo, org, name) {
  return [
    { label: 'numeric ids', provider_account_id: String(repo.owner.id), repo_id: String(repo.id) },
    { label: 'names', provider_account_id: org, repo_id: name },
  ]
}

export const REFRESH_FIX = `first check repo_id and owner_id: Cloudflare answers 8000008 too when they are not this repo's numeric GitHub ids (2026-11-10: run 41 sent the names and failed six times, run 42 sent the numeric ids and connected a repo made the same day with no click). Only when the ids are right and it still fails (2026-10-08, runs 7 and 8): open https://github.com/organizations/<org>/settings/installations > Cloudflare Workers and Pages > Configure, switch Repository access to "Only select repositories" and back to "All repositories", press Save, then run again`

// A typo in the repo_id / owner_id inputs must not connect the Worker to another repo of ours:
// when Cloudflare names the connection it saved, the names must be this org and repo.
export function assertConnectionNames(result, org, name, label) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
  const got = { org: result.provider_account_name, name: result.repo_name }
  if ((got.org && !same(got.org, org)) || (got.name && !same(got.name, name))) {
    throw new Error(`Cloudflare saved the connection (${label}) for ${got.org || '?'}/${got.name || '?'}, not ${org}/${name}: check the repo_id and owner_id inputs`)
  }
  if (!got.org && !got.name) log('repo connection', `Cloudflare's answer names no repo (${label}); the ids could not be cross-checked`)
}

// Saves the repository connection Workers Builds needs before a build configuration can exist
// (PUT /builds/repos/connections, "the repository connection required by build triggers").
// The public API lists neither connected Git accounts nor their repositories and offers no
// re-sync, so this upsert is the only way to see whether Cloudflare knows the repo yet: it is
// retried in case Cloudflare lags behind a repo created moments ago (run 42 needed no retry), with every answer logged.
export async function connectRepo(cf, { repo, org, name, tries = CONNECT_TRIES, waitMs = CONNECT_WAIT_MS }) {
  const forms = repoIdForms(repo, org, name)
  let refused = []
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    refused = []
    for (const { label, ...ids } of forms) {
      const git = { provider_type: 'github', provider_account_name: org, repo_name: name, ...ids }
      const r = await cf('/builds/repos/connections', { method: 'PUT', body: git })
      if (r.ok && r.json?.success && r.json?.result) {
        assertConnectionNames(r.json.result, org, name, label)
        log('repo connection', `Cloudflare knows ${org}/${name} by ${label}`)
        return git
      }
      // Only "disconnected from your Git account" (wrong ids, or a repo Cloudflare does not know) is retried;
      // every other answer (cfClient already throws on 401, 403 and 5xx) stops the run at once.
      const unknownRepo = r.status === 404 && (r.json?.errors || []).some((e) => e.code === 8000008)
      if (!unknownRepo) throw new Error(`Cloudflare PUT /builds/repos/connections (${label}): ${errorsOf(r)}`)
      refused.push(`${label}: ${errorsOf(r)}`)
    }
    if (attempt < tries) {
      log('repo connection', `Cloudflare does not know ${org}/${name} yet (${refused.join('; ')}); try ${attempt + 1} of ${tries} in ${waitMs / 1000} s`)
      await sleep(waitMs)
    }
  }
  throw new Error(`Workers Builds does not see ${org}/${name} through the GitHub app after ${tries} tries: ${refused.join('; ')}. Fix: ${REFRESH_FIX.replaceAll('<org>', org)}`)
}

// An existing Worker keeps its triggers, so a changed "build" in projects/<name>.json never reached
// them (anime-filter, 2026-11-30). Each trigger whose build command differs is patched; the
// preview trigger is the one whose deploy command is a preview/versions upload, the other is production.
export async function syncBuildCommands(cf, tag, commands, config = {}, { deploy = false } = {}) {
  // The preview (branch) build settings live in the Worker's own build configuration, not in a trigger.
  // `deploy` (a game with D1, whose npm scripts apply the migrations) syncs the deploy commands too; every other project keeps its own.
  const base = config.previews_base_config
  const prevChange = {}
  if (base && commands.previews.build_command && base.build_command !== commands.previews.build_command) prevChange.build_command = commands.previews.build_command
  if (deploy && base && commands.previews.deploy_command && base.deploy_command !== commands.previews.deploy_command) prevChange.deploy_command = commands.previews.deploy_command
  if (Object.keys(prevChange).length) {
    const patched = await cf(`/builds/workers/${tag}`, { method: 'PATCH', body: { previews_base_config: { ...base, ...prevChange } } })
    if (!patched.ok || patched.json?.success === false) throw new Error(`Cloudflare did not update the preview build settings: ${errorsOf(patched)}`)
    log('builds', `preview settings updated: ${JSON.stringify(prevChange)}`)
  }
  const listed = await cf(`/builds/workers/${tag}/triggers`)
  for (const t of listed.json?.result || []) {
    const want = /wrangler (preview|versions upload)|deploy:preview/.test(t.deploy_command || '') ? commands.previews : commands.production
    const change = {}
    if (want.build_command && t.build_command !== want.build_command) change.build_command = want.build_command
    if (deploy && want.deploy_command && t.deploy_command !== want.deploy_command) change.deploy_command = want.deploy_command
    if (!Object.keys(change).length) continue
    const patched = await cf(`/builds/triggers/${t.trigger_uuid}`, { method: 'PATCH', body: change })
    if (!patched.ok || patched.json?.success === false) throw new Error(`Cloudflare did not update the build settings of trigger ${t.trigger_name || '?'}: ${errorsOf(patched)}`)
    log('builds', `trigger ${t.trigger_name || '?'}: updated ${JSON.stringify(change)}`)
  }
  // What the settings say after the sync (commands only, never ids or tokens), so a run's log shows why a branch build runs what it runs.
  try {
    const after = (await cf(`/builds/workers/${tag}`)).json?.result || {}
    const trig = ((await cf(`/builds/workers/${tag}/triggers`)).json?.result || []).map((t) => `[${(t.branch_includes || []).join(',')}] ${t.build_command}`)
    log('builds', redact(`now: production "${after.production_settings?.build_command}", previews "${after.previews_base_config?.build_command}", previews_enabled ${after.previews_enabled}, triggers ${JSON.stringify(trig)}`))
  } catch (err) { log('builds', `could not read the settings back: ${redact(err.message)}`) }
}

// Only a game with D1 syncs the deploy commands of an existing Worker: its npm scripts apply the migrations; every other project keeps its own.
export function syncsDeploy({ kind, d1 }) {
  return kind === 'game' && d1 === true
}

export async function ensureBuilds(cf, { tag, git, org, name, branch, d1, buildTokenUuid, commands = buildCommands(d1), syncDeploy = false }) {
  const existing = await cf(`/builds/workers/${tag}`)
  if (existing.ok) { log('builds', 'already connected'); await syncBuildCommands(cf, tag, commands, existing.json.result, { deploy: syncDeploy }); return existing.json.result }
  const created = await cf('/builds/workers', {
    method: 'POST',
    body: {
      script_tag: tag,
      git_repository: { ...git, branch },
      production_settings: { ...commands.production, build_token_uuid: buildTokenUuid, root_directory: '/' },
      previews_enabled: true,
      previews_base_config: { ...commands.previews, build_token_uuid: buildTokenUuid, root_directory: '/' },
    },
  })
  if (!created.ok || !created.json?.success || !created.json?.result) {
    // Run 7 on 2026-10-08 answered 404 / 8000008 "This project is disconnected from your Git
    // account" here and the run went on as if connected. Any non-success stops the run now.
    const errors = errorsOf(created)
    const linkFix = `link the GitHub org to Claude's Cloudflare account once (Workers & Pages > Create > Import a repository > Add account > ${org} > All repositories); if it is linked, ${REFRESH_FIX.replaceAll('<org>', org)}`
    throw new Error(`Workers Builds did not connect ${org}/${name}: ${errors}. Fix: ${(created.json?.errors || []).some((e) => e.code === 8000008) ? linkFix : `check the answer above; if it names the Git account, ${linkFix}`}`)
  }
  log('builds', `connected ${org}/${name} (${branch})`)
  return created.json.result
}

const HOOK_NAME = 'claude-setup first build'

// The hook id, whatever the answer calls it (the schema says deploy_hook_uuid; runs showed
// answers the schema did not predict, so the other names seen in Cloudflare docs count too).
export function hookIdFrom(result) {
  const r = result?.deploy_hook || result || {}
  return r.deploy_hook_uuid || r.hook_id || r.uuid || r.id || null
}

// Workers Builds paths take the script tag, not the name (a 404 comes back as an empty answer).
async function listHooks(cf, tag) {
  const list = await cf(`/builds/workers/${tag}/deploy_hooks`)
  const result = list.json?.result
  return Array.isArray(result) ? result : Array.isArray(result?.deploy_hooks) ? result.deploy_hooks : []
}

async function deleteHook(cf, tag, id) {
  await cf(`/builds/workers/${tag}/deploy_hooks/${id}`, { method: 'DELETE' }).catch(() => log('deploy hook', 'not deleted; remove it in the dashboard (Settings > Build > Deploy hooks)'))
}

// Hooks an earlier run left behind (its uuid alone starts builds) go first.
async function removeOldHooks(cf, tag) {
  for (const hook of await listHooks(cf, tag)) {
    const id = hookIdFrom(hook)
    if (hook.deploy_hook_name === HOOK_NAME && id) { log('deploy hook', 'removing one left by an earlier run'); await deleteHook(cf, tag, id) }
  }
}

async function makeHook(cf, tag, branch) {
  const made = await cf(`/builds/workers/${tag}/deploy_hooks`, { method: 'POST', body: { deploy_hook_name: HOOK_NAME, branch } })
  const direct = made.ok ? hookIdFrom(made.json?.result) : null
  if (direct) return direct
  // An empty or unexpected answer: the hook may still exist, so the list is the second source.
  const listed = (await listHooks(cf, tag)).find((h) => h.deploy_hook_name === HOOK_NAME && h.branch === branch)
  const fromList = hookIdFrom(listed)
  if (fromList) return fromList
  throw new Error(`deploy hook not made: POST answered ${describe(made)}`)
}

async function startBuild(cf, tag, name, branch) {
  // A config made with POST /builds/workers lists no legacy trigger (run 5 on 2026-10-08:
  // "status 200, 0 listed"), so a trigger is used when one exists and a deploy hook otherwise:
  // POST /builds/workers/{tag}/deploy_hooks makes a hook for the branch, an unauthenticated
  // POST to /workers/builds/deploy_hooks/{uuid} starts the build (Cloudflare docs, Deploy Hooks),
  // and the hook is deleted again because its uuid alone can start builds.
  const triggers = await cf(`/builds/workers/${tag}/triggers`)
  const production = (triggers.json?.result || []).find((t) => (t.branch_includes || []).includes(branch)) || (triggers.json?.result || [])[0]
  if (production) {
    const started = await cf(`/builds/triggers/${production.trigger_uuid}/builds`, { method: 'POST', body: { branch } })
    const uuid = started.json?.result?.build_uuid
    if (!uuid) throw new Error(`trigger answered without a build uuid: ${describe(started)}`)
    return uuid
  }
  await removeOldHooks(cf, tag)
  const hookId = await makeHook(cf, tag, branch)
  try {
    const fired = await api('https://api.cloudflare.com/client/v4', null, `/workers/builds/deploy_hooks/${hookId}`, { method: 'POST' })
    log('api', `POST /workers/builds/deploy_hooks/<hook> → ${describe(fired)}`)
    const uuid = fired.json?.result?.build_uuid
    if (!fired.ok || !uuid) throw new Error(`deploy hook did not start a build: ${describe(fired)}`)
    log('build', 'started through a deploy hook')
    return uuid
  } finally {
    await deleteHook(cf, tag, hookId)
  }
}

async function firstBuild(cf, tag, name, branch) {
  const uuid = await startBuild(cf, tag, name, branch)
  log('build', `started ${uuid}`)
  const until = Date.now() + BUILD_WAIT_MS
  while (Date.now() < until) {
    await sleep(POLL_MS)
    const b = await cf(`/builds/builds/${uuid}`)
    const state = buildState(b.json?.result)
    log('build', state.running ? state.status : `${state.status}, outcome ${state.outcome}`)
    if (!state.running) return { uuid, status: state.outcome }
  }
  return { uuid, status: 'timeout' }
}

// A build's status says whether it still runs (queued, initializing, running, stopped), its
// build_outcome how it ended (success, fail, skipped, cancelled, terminated). Run 9 on
// 2026-10-08 deployed fine and was reported red because "stopped" was read as a failure.
export function buildState(result) {
  const status = result?.status || 'unknown'
  const running = !result || ['queued', 'pending', 'initializing', 'running', 'in_progress'].includes(status)
  return { status, running, outcome: running ? null : result.build_outcome || status }
}

async function ensureSecret(cf, name, key, text) {
  const list = await cf(`/workers/scripts/${name}/secrets`)
  if ((list.json?.result || []).some((s) => s.name === key)) { log('secret', `${key} exists`); return }
  await cf(`/workers/scripts/${name}/secrets`, { method: 'PUT', body: { name: key, text, type: 'secret_text' } })
  log('secret', `${key} set`)
}

// A repo-only project (`"kind": "repo"`) starts from one README; its first PR brings the code.
export function writeRepoReadme(dir, name) {
  writeFileSync(join(dir, 'README.md'), `# ${name}\n\nMade by claude-setup's new-project workflow (\`"kind": "repo"\`): a private repo, no Worker. The first PR brings the code and its CLAUDE.md.\n`)
}

function pushScaffold(dir, org, name, branch, token, message = `feat: day-zero site for ${name}`) {
  const run = (args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  run(['init', '-q', '-b', branch])
  run(['config', 'user.name', 'Claude'])
  run(['config', 'user.email', 'noreply@anthropic.com'])
  run(['add', '-A'])
  run(['commit', '-q', '-m', `${message}\n\nMade by claude-setup's new-project workflow.`])
  try {
    run(['push', '-q', `https://x-access-token:${token}@github.com/${org}/${name}.git`, `HEAD:${branch}`])
  } catch (err) {
    throw new Error(`git push to ${org}/${name} failed: ${String(err.stderr || err.message).replaceAll(token, '***').slice(0, 300)}`)
  }
}

async function repoOnly(gh, { org, name, repo, branch, token }) {
  if (await repoIsEmpty(gh, org, name)) {
    const dir = mkdtempSync(join(tmpdir(), 'new-project-'))
    writeRepoReadme(dir, name)
    pushScaffold(dir, org, name, branch, token, `docs: start ${name}`)
    log('repo', `pushed a README to ${branch}; no Worker for kind "repo"`)
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${name}\n\n- Repo: ${repo.html_url} (private, kind "repo": no Worker)\n`)
  console.log(JSON.stringify({ repo: repo.html_url, kind: 'repo' }, null, 2))
}

// A dispatch by NAME: the registry on main wins; without it the workflow inputs count, and an unregistered game never gets a database.
export function projectFromEnv(name, vars, readJson) {
  const kind = vars.KIND || undefined
  return projectConfig(name, readJson(`projects/${name}.json`) || { d1: kind === 'game' ? false : vars.D1 !== 'false', org: vars.ORG || undefined, kind })
}

export async function main() {
  const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)
  const registered = Boolean(validName(process.env.NAME || '') && readJson(`projects/${process.env.NAME}.json`))
  const project = process.env.NAME
    ? projectFromEnv(process.env.NAME, process.env, readJson)
    : projectFromBranch(process.env.PROJECT_BRANCH, readJson)
  if (!project) throw new Error('NAME is not set and the branch is not new/<name>')
  const { name, d1, kind, org, repo: repoName, existing, commands, secret, kv } = project
  if (!validName(name)) throw new Error(`name "${name}" must be lowercase letters, digits and dashes`)
  if (!validRepo(repoName)) throw new Error(`repo "${repoName}" is not a GitHub repo name`)
  if (org !== ORG) throw new Error(`org "${org}": projects live in ${ORG} only`)
  const cfToken = env('CLOUDFLARE_API_TOKEN')
  const account = env('CLOUDFLARE_ACCOUNT_ID')
  const cf = cfClient(cfToken, account)
  const gh = ghClient(env('PROJECTS_GITHUB_TOKEN', false))

  // Token-free path: the repo was made with the laptop's gh login (docs/USING.md), so the Worker and
  // Builds steps need only the Cloudflare key. Only on purpose (GITHUB_TOKEN_FREE=true, the
  // workflow_dispatch input); a missing or expired PAT stops the run instead of switching silently.
  let found = null
  if (process.env.GITHUB_TOKEN_FREE !== 'true') {
    if (!env('PROJECTS_GITHUB_TOKEN', false)) throw new Error('PROJECTS_GITHUB_TOKEN is not set: make the repo with the laptop gh login and run the workflow with token_free true (docs/USING.md)')
    found = await gh(`/repos/${org}/${repoName}`)
    if (found.status === 401) throw new Error('PROJECTS_GITHUB_TOKEN answered 401 (expired): make the repo with the laptop gh login and run the workflow with token_free true (docs/USING.md)')
  }
  const tokenFree = found === null
  const ghToken = tokenFree ? '' : env('PROJECTS_GITHUB_TOKEN')
  if (tokenFree && kind === 'repo') throw new Error(`kind "repo" only makes a repo: make it with the laptop's gh login (gh repo create ${org}/${repoName} --private), no workflow needed`)
  // Without the token nothing proves the repo is ours (no MARKER check), so the reviewed registry on main has to.
  if (tokenFree && !registered) throw new Error(`token-free: ${name} is not registered; add projects/${name}.json on main through the gate first (projects/README.md), then run again`)
  if (!tokenFree) {
    if (existing && !found.ok) throw new Error(`${org}/${repoName} not found (${found.status}); an existing-repo project creates nothing, so check the "repo" name in projects/${name}.json`)
    if (!existing && found.ok && !String(found.json?.description || '').includes(MARKER)) throw new Error(`${org}/${repoName} exists and was not made by new-project; register it with "repo" in projects/${name}.json on main to deploy it`)
  }
  const ids = { repoId: process.env.REPO_ID, ownerId: process.env.OWNER_ID }
  if (tokenFree && !(/^\d+$/.test(ids.repoId || '') && /^\d+$/.test(ids.ownerId || ''))) throw new Error(`token_free needs the numeric GitHub ids as inputs repo_id and owner_id: gh api -X GET search/repositories -f q='repo:${org}/${repoName}' --jq '.items[0] | {id, owner_id: .owner.id}' (docs/USING.md, step 2)`)
  const repo = tokenFree ? tokenFreeRepo(org, repoName, ids) : existing ? found.json : await ensureRepo(gh, org, repoName)
  const branch = existing && !tokenFree ? repo.default_branch : 'main'
  if (!validBranch(branch || '')) throw new Error(`default branch "${branch}" of ${org}/${repoName} is not a branch name`)
  if (kind === 'repo') return repoOnly(gh, { org, name: repoName, repo, branch, token: ghToken })
  // A same-name Worker is adopted on a re-run for a repo this workflow made, or when it is tagged or pinned (workerIsOurs).
  // Token-free re-runs adopt only a Worker proven ours: the WORKER_TAG, or the id the registry pins.
  const adopt = tokenFree ? !existing : Boolean(found.ok) && !existing

  // The Worker proof comes first: a name that is not ours stops the run before any database, KV or push exists.
  const worker = await ensureWorker(cf, name, randomBytes(32).toString('base64url'), { adopt, provenOnly: tokenFree, pinnedId: project.worker })
  const liveId = d1 ? await ensureD1(cf, name) : undefined
  const previewId = d1 ? await ensureD1(cf, `${name}-preview`) : undefined
  const kvIds = {}
  for (const binding of kv) {
    kvIds[binding] = { live: await ensureKv(cf, name, binding), preview: await ensureKv(cf, name, `${binding}-preview`) }
  }

  if (tokenFree) log('repo', 'token-free: nothing read or pushed on GitHub; the repo must already hold its code on main, or the first build fails')
  else if (existing && await repoIsEmpty(gh, org, repoName)) throw new Error(`${org}/${repoName} is empty; an existing-repo project needs its code on ${branch}`)
  else if (await repoIsEmpty(gh, org, repoName)) {
    const dir = mkdtempSync(join(tmpdir(), 'new-project-'))
    writeScaffold(dir, { name, d1, liveId, previewId, kind, org, repo: repoName })
    pushScaffold(dir, org, repoName, branch, ghToken)
    log('repo', `pushed the day-zero site to ${branch}`)
  } else {
    log('repo', 'has commits, nothing pushed')
  }

  const buildTokenUuid = await pickBuildToken(cf, process.env.BUILD_TOKEN_NAME, process.env.CLOUDFLARE_BUILD_TOKEN)
  const git = await connectRepo(cf, { repo, org, name: repoName })
  await ensureBuilds(cf, { tag: worker.id, git, org, name: repoName, branch, d1, buildTokenUuid, commands, syncDeploy: syncsDeploy({ kind, d1 }) })
  const build = await firstBuild(cf, worker.id, name, branch)
  if (build.status === 'success' && secret) await ensureSecret(cf, name, 'BETTER_AUTH_SECRET', randomBytes(32).toString('base64url'))

  const sub = await cf('/workers/subdomain')
  const url = `https://${name}.${sub.json?.result?.subdomain}.workers.dev`
  const result = { repo: repo.html_url, url, worker: worker.id, d1: d1 ? { live: liveId, preview: previewId } : null, kv: kvIds, build }
  console.log(JSON.stringify(result, null, 2))
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${name}\n\n- Repo: ${repo.html_url}\n- Live: ${url}\n- First build: ${build.status} (${build.uuid})\n- D1: ${d1 ? `${liveId} / preview ${previewId}` : 'none'}\n`)
  }
  if (build.status !== 'success') throw new Error(`first build ended with ${build.status}; logs: Cloudflare → Workers & Pages → ${name} → Builds`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(`[new-project] ${err.message}`); process.exit(1) })
}

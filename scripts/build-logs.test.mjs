import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { logLines, latestBuild, recentLines, openBuilds, scrub, validBranch, isProduction, pickTrigger, triggerBuild, commandClass } from './build-logs.mjs'

test('logLines keeps the tail and reads [time, text] pairs and plain strings', () => {
  const json = { result: { lines: [['t1', 'one'], ['t2', 'two'], 'three'] } }
  assert.deepEqual(logLines(json, 2), ['two', 'three'])
  assert.deepEqual(logLines(null), [])
})

test('logLines hides ids and token-like strings', () => {
  const json = { result: { lines: [['t', 'hook 764d0fbf-4683-4d83-8d3c-16b144363ff2 worker 2e53788183964d888ce090f30ea2ea32']] } }
  assert.deepEqual(logLines(json), ['hook *** worker ***'])
})

test('latestBuild picks the newest by created_on', () => {
  const builds = [{ build_uuid: 'a', created_on: '2026-10-08T20:01:00Z' }, { build_uuid: 'b', created_on: '2026-10-08T20:05:00Z' }]
  assert.equal(latestBuild(builds).build_uuid, 'b')
  assert.equal(latestBuild([]), null)
})

test('scrub hides secret-looking pairs, URL credentials and bearer headers', () => {
  assert.equal(scrub('STRIPE_SECRET_KEY=sk_test_abc api_key: "x y"'), 'STRIPE_SECRET_KEY=*** api_key: ***')
  assert.equal(scrub('fetch https://user:pa55@example.com/x'), 'fetch https://***@example.com/x')
  assert.equal(scrub('Authorization: Bearer abc.def'), 'Authorization: *** ***')
  assert.equal(scrub('npm run build ok'), 'npm run build ok')
})

test('scrub hides vendor tokens and flag or keyword values after a space', () => {
  assert.equal(scrub('key sk_live_51Habcdefghijklmnopqrst and whsec_abc1 and xoxb-12-ab'), 'key *** and *** and ***')
  assert.equal(scrub('AKIAABCDEFGHIJKLMNOP github_pat_11abc ghp_abc'), '*** *** ***')
  assert.equal(scrub('npx wrangler --api-token abcdef1234567890 deploy'), 'npx wrangler --api-token *** deploy')
  assert.equal(scrub('--secret abcdef1234'), '--secret ***')
  assert.equal(scrub('npm warn config token abc123'), 'npm warn config token ***')
  assert.equal(scrub('password abc'), 'password ***')
})

test('recentLines lists builds newest first and scrubs user-chosen branch names', () => {
  const lines = recentLines([
    { created_on: '2026-10-26T10:00:00Z', status: 'stopped', build_outcome: 'success', build_trigger_metadata: { branch: 'main', commit_hash: 'abcdef123456' } },
    { created_on: '2026-10-26T11:00:00Z', status: 'queued', build_outcome: null, build_trigger_metadata: { branch: 'x-sk_live_51Habcdefghijklmnopqrst', commit_hash: '1234567890' } },
  ])
  assert.equal(lines.length, 2)
  assert.equal(lines[0], '[build-logs] recent: 2026-10-26T11:00:00Z queued/null x-*** 1234567')
  assert.equal(lines[1], '[build-logs] recent: 2026-10-26T10:00:00Z stopped/success main abcdef1')
  assert.deepEqual(recentLines(undefined), [])
})

test('openBuilds keeps only unfinished builds older than the limit', () => {
  const now = Date.parse('2026-10-26T12:00:00Z')
  const builds = [
    { created_on: '2026-10-26T11:00:00Z', status: 'queued' },
    { created_on: '2026-10-26T11:55:00Z', status: 'queued' },
    { created_on: '2026-10-26T10:00:00Z', status: 'stopped' },
  ]
  assert.deepEqual(openBuilds(builds, now), [builds[0]])
  assert.deepEqual(openBuilds(undefined, now), [])
})

test('validBranch takes git refs only and the production branch is refused', () => {
  assert.equal(validBranch('claude/project-thread-1ei5r9'), true)
  for (const bad of ['', undefined, 'a b', 'x;rm', '../x', '-x', 'a..b', '$(id)']) assert.equal(validBranch(bad), false, String(bad))
  assert.equal(isProduction('main'), true)
  assert.equal(isProduction('release', { branch_includes: ['release'] }), true)
  assert.equal(isProduction('claude/x', { branch_includes: ['main'] }), false)
})

const prod = { trigger_uuid: 'p', trigger_name: 'production', branch_includes: ['main'], deploy_command: 'npx wrangler deploy' }
const prev = { trigger_uuid: 'v', trigger_name: 'preview', branch_includes: ['*'], deploy_command: 'npx wrangler versions upload' }
const fakeCf = (triggers, calls = []) => async (path, method = 'GET', body) => { calls.push([method, path, body]); return { json: { result: path.endsWith('/triggers') ? triggers : { build_uuid: 'b1' } } } }

test('pickTrigger takes the one preview trigger and refuses none, two or a production-only list', () => {
  assert.equal(pickTrigger([prod, prev]).trigger_name, 'preview')
  assert.throws(() => pickTrigger([prod]), /exactly one preview trigger/)
  assert.throws(() => pickTrigger([]), /exactly one preview trigger/)
  assert.throws(() => pickTrigger([prev, { ...prev, trigger_name: 'other' }]), /exactly one preview trigger/)
  assert.throws(() => pickTrigger([{ ...prev, branch_includes: ['main'] }]), /exactly one preview trigger/) // versions upload but it builds main: not a preview trigger
  assert.throws(() => pickTrigger([{ ...prev, deploy_command: 'npx wrangler versions deploy' }]), /exactly one preview trigger/)
  assert.throws(() => pickTrigger([{ ...prev, deploy_command: '' }]), /exactly one preview trigger/) // no positive preview signal: refused
})

test('triggerBuild posts the branch to the preview trigger and follows the returned build id until it stops', async () => {
  const calls = []
  const seen = []
  const getBuild = async (uuid) => { seen.push(uuid); return seen.length < 3 ? { status: 'running' } : { status: 'stopped', build_outcome: 'success' } }
  const r = await triggerBuild(fakeCf([prod, prev], calls), 'w', 'claude/x', getBuild, async () => {})
  assert.deepEqual(r, { uuid: 'b1', finished: true, outcome: 'success' })
  assert.deepEqual(calls.find((c) => c[0] === 'POST'), ['POST', '/builds/triggers/v/builds', { branch: 'claude/x' }])
  assert.deepEqual(seen, ['b1', 'b1', 'b1'])
})

test('triggerBuild throws on an invalid or production branch and posts nothing', async () => {
  const calls = []
  await assert.rejects(() => triggerBuild(fakeCf([prev], calls), 'w', 'a b', async () => null, async () => {}), /not a plain git branch/)
  await assert.rejects(() => triggerBuild(fakeCf([prev], calls), 'w', 'main', async () => null, async () => {}), /production branch/)
  assert.equal(calls.some((c) => c[0] === 'POST'), false)
})

test('triggerBuild reports a build that never appears or never stops as not finished', async () => {
  const never = await triggerBuild(fakeCf([prev]), 'w', 'claude/x', async () => undefined, async () => {}, 60000)
  assert.equal(never.finished, false)
  const slow = await triggerBuild(fakeCf([prev]), 'w', 'claude/x', async () => ({ status: 'running' }), async () => {}, 60000)
  assert.equal(slow.finished, false)
})

test('the refusal names the trigger fields and a command class, never the raw command', () => {
  const secretish = { ...prod, deploy_command: 'npx wrangler deploy --var X=1', build_command: 'npm ci', root_directory: '/' }
  let message = ''
  try { pickTrigger([secretish]) } catch (e) { message = e.message }
  assert.match(message, /fields \[[^\]]*branch_includes[^\]]*\]/)
  assert.match(message, /command deploy/)
  assert.doesNotMatch(message, /--var|X=1/)
  assert.equal(commandClass('npx wrangler versions upload'), 'preview')
  assert.equal(commandClass(''), 'none')
  assert.equal(commandClass('npx wrangler versions upload && npx wrangler versions deploy'), 'deploy') // a chained gradual deploy is a deploy
  assert.equal(commandClass('npx wrangler versions upload; npx wrangler deploy'), 'deploy')
  assert.equal(commandClass('npm run deploy:preview'), 'preview')
  assert.equal(commandClass('npx wrangler versions upload'), 'preview')
})

test('triggerBuild refuses a branch the production trigger builds, even if it is not called main', async () => {
  const calls = []
  const odd = { ...prod, branch_includes: ['release'] }
  await assert.rejects(() => triggerBuild(fakeCf([odd, prev], calls), 'w', 'release', async () => null, async () => {}), /production branch/)
  assert.equal(calls.some((c) => c[0] === 'POST'), false)
})

test('BUILD_ID: only a plain uuid, and only a build of the named Worker', async () => {
  const { validBuildId, pickWanted } = await import('./build-logs.mjs')
  assert.equal(validBuildId('b34fe71f-f233-44d7-920b-d51e7c7a28d1'), true)
  for (const bad of ['', '----', '../x', 'b34fe71f-f233-44d7-920b-d51e7c7a28d1/x']) assert.equal(validBuildId(bad), false)
  assert.throws(() => pickWanted(null, 'w'), /without that build/)
  assert.throws(() => pickWanted({ build_uuid: 'u', trigger: { external_script_id: 'other' } }, 'w', [{ id: 'other', name: 'o' }]), /another Worker/)
  assert.equal(pickWanted({ build_uuid: 'u', trigger: { external_script_id: 'w' } }, 'w').build_uuid, 'u')
  assert.equal(pickWanted({ build_uuid: 'u' }, 'w').build_uuid, 'u')
})

// replaces the test of the strict owner rule, which anime-filter's branch build (unknown owner field) disproved
test('a BUILD_ID of another known Worker is refused and names it (scrubbed); an unknown owner field is accepted', async () => {
  const { pickWanted } = await import('./build-logs.mjs')
  const build = (owner) => ({ build_uuid: 'u', trigger: { external_script_id: owner } })
  assert.throws(() => pickWanted(build('other'), 'w', [{ id: 'other', name: 'my-other-app' }]), /it is my-other-app/)
  assert.throws(() => pickWanted(build('my-other-app'), 'w', [{ id: 'other', name: 'my-other-app' }]), /another Worker/)
  assert.throws(() => pickWanted(build('other'), 'w', [{ id: 'other', name: 'sk_live_abc123' }]), (e) => !e.message.includes('sk_live_abc123'))
  assert.equal(pickWanted(build('something-unknown'), 'w', [{ id: 'w', name: 'mine' }]).build_uuid, 'u')
  assert.equal(pickWanted(build('w'), 'w', []).build_uuid, 'u')
})

test('triggerLine names the trigger and commands, scrubs secrets, never prints ids, and survives a bare trigger', async () => {
  const { triggerLine } = await import('./build-logs.mjs')
  const line = triggerLine({ trigger_uuid: 'b34fe71f-f233-44d7-920b-d51e7c7a28d1', trigger_name: 'prod', build_command: 'npm run build && TOKEN=abc123 node x', deploy_command: 'npx wrangler deploy', branch_includes: ['main'] })
  assert.match(line, /name prod, build "npm run build && TOKEN=\*\*\* node x", deploy "npx wrangler deploy", branches \[main\]/)
  assert.ok(!line.includes('b34fe71f') && !line.includes('abc123'))
  assert.match(triggerLine({}), /name \?, build "\?", deploy "\?", branches \[\], excluded \[\]/)
})

test('triggerFix sets the registered command on the own trigger of one non-production branch only', async () => {
  const { triggerFix } = await import('./build-logs.mjs')
  const t = (o) => ({ trigger_uuid: 'u', build_command: 'npm run build && cp -r x dist/', deploy_command: 'npx wrangler preview', branch_includes: ['claude/x'], ...o })
  assert.deepEqual(triggerFix(t(), 'npm run build', 'claude/x'), { build_command: 'npm run build' })
  assert.equal(triggerFix(t({ build_command: 'npm run build' }), 'npm run build', 'claude/x'), null)
  for (const includes of [['main'], ['*'], ['ma*'], ['claude/x', 'main'], [], undefined, ['claude/y']]) assert.throws(() => triggerFix(t({ branch_includes: includes }), 'npm run build', 'claude/x'), /own trigger/)
  assert.throws(() => triggerFix(t({ branch_includes: ['main'] }), 'npm run build', 'main'), /own trigger/)
  assert.throws(() => triggerFix(t({ deploy_command: 'npx wrangler deploy' }), 'npm run build', 'claude/x'), /preview command/)
  for (const bad of ['rm -rf $(curl x)', 'a; b', 'a `b`', 'a\nb', '', undefined, 5]) assert.throws(() => triggerFix(t(), bad, 'claude/x'), /plain command/)
  assert.throws(() => triggerFix({}, 'npm run build', 'claude/x'), /no trigger/)
})

test('triggerFix also sets the preview deploy command for a game with D1, and only a plain preview command', async () => {
  const { triggerFix } = await import('./build-logs.mjs')
  const t = (o = {}) => ({ trigger_uuid: 'u', branch_includes: ['claude/x'], build_command: 'npm run build', deploy_command: 'npx wrangler preview', ...o })
  assert.deepEqual(triggerFix(t(), 'npm run build', 'claude/x', 'npm run deploy:preview'), { deploy_command: 'npm run deploy:preview' })
  assert.deepEqual(triggerFix(t({ build_command: 'old' }), 'npm run build', 'claude/x', 'npm run deploy:preview'), { build_command: 'npm run build', deploy_command: 'npm run deploy:preview' })
  assert.equal(triggerFix(t({ deploy_command: 'npm run deploy:preview' }), 'npm run build', 'claude/x', 'npm run deploy:preview'), null)
  assert.equal(triggerFix(t(), 'npm run build', 'claude/x'), null, 'no deploy command wanted: the deploy command is left alone')
  for (const bad of ['npm run deploy', 'npx wrangler deploy', 'npm run deploy:preview; rm x', 5]) assert.throws(() => triggerFix(t(), 'npm run build', 'claude/x', bad), /plain preview command/)
})

test('FIX_TRIGGER wants a preview deploy command only for a game with D1', async () => {
  const { wantedPreviewDeploy } = await import('./build-logs.mjs')
  const { projectConfig } = await import('./new-project.mjs')
  assert.equal(wantedPreviewDeploy(projectConfig('g', { kind: 'game', d1: true })), 'npm run deploy:preview')
  for (const cfg of [{ kind: 'game', d1: false }, { kind: 'game' }, { kind: 'site', d1: true }, { kind: 'site', d1: false }, { kind: 'site', d1: true, preview: 'npx wrangler preview' }]) {
    assert.equal(wantedPreviewDeploy(projectConfig('p', cfg)), undefined, JSON.stringify(cfg))
  }
})

test('limitLine says whether the free build minutes are used up, and never guesses', async () => {
  const { limitLine } = await import('./build-logs.mjs')
  const asked = []
  const line = (result) => limitLine(async (path, method = 'GET') => { asked.push(`${method} ${path}`); return { json: { result } } })
  const refresh = '2026-12-31T23:59:59.999Z'
  assert.equal(await line({ has_reached_build_minutes_limit: true, build_minutes_refresh_on: refresh }), `[build-logs] free build minutes: USED UP, they refresh on ${refresh}`)
  assert.equal(await line({ has_reached_build_minutes_limit: false, build_minutes_refresh_on: refresh }), `[build-logs] free build minutes: not used up, they refresh on ${refresh}`)
  // a paid plan answers null for both
  assert.equal(await line({ has_reached_build_minutes_limit: null, build_minutes_refresh_on: null }), '[build-logs] free build minutes: unknown, Cloudflare answered {"has_reached_build_minutes_limit":null,"build_minutes_refresh_on":null}')
  assert.equal(await line(undefined), '[build-logs] free build minutes: unknown, Cloudflare answered {}')
  assert.deepEqual([...new Set(asked)], ['GET /builds/account/limits'])
  const refused = await limitLine(async () => { throw new Error('/builds/account/limits → 403 for 764d0fbf-4683-4d83-8d3c-16b144363ff2, token abc123') })
  assert.equal(refused, '[build-logs] free build minutes: unknown, Cloudflare answered /builds/account/limits → 403 for ***, token ***')
})

// The whole script against a pretend Cloudflare: the line comes before the builds, and a refused limits call stops nothing.
test('a run says the build minutes first and then the builds, also when Cloudflare refuses the limits call', () => {
  const run = (limits) => {
    const stub = `globalThis.fetch = async (url) => {
      const path = String(url).split('/accounts/acc')[1]
      const answer = (result, status = 200) => ({ status, ok: status < 400, text: async () => JSON.stringify({ result }) })
      if (path.startsWith('/workers/workers')) return answer([{ id: 'w1', name: 'yland' }, { id: 'w2', name: 'a-private-worker' }])
      if (path === '/builds/account/limits') return ${limits}
      if (path.endsWith('/logs')) return answer({ lines: [['t', 'Initializing build environment...']] })
      return answer([{ build_uuid: 'b1', status: 'stopped', build_outcome: 'skipped', created_on: '2026-12-27T13:47:40Z', build_trigger_metadata: { branch: 'x', commit_hash: '4ad6519a' } }])
    }`
    const env = { ...process.env, NAME: 'yland', CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'acc', BUILD_BRANCH: '', BUILD_ID: '', CANCEL: '', FIX_TRIGGER: '' }
    return execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`, fileURLToPath(new URL('./build-logs.mjs', import.meta.url))], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, encoding: 'utf8' }).trim().split('\n')
  }
  const rest = ['[build-logs] recent: 2026-12-27T13:47:40Z stopped/skipped x 4ad6519', '[build-logs] 0 of 1 builds are older than 10 min and not stopped', '[build-logs] yland: stopped, outcome skipped, branch x, commit 4ad6519, created 2026-12-27T13:47:40Z', 'Initializing build environment...']
  assert.deepEqual(run("answer({ has_reached_build_minutes_limit: true, build_minutes_refresh_on: '2026-12-31T23:59:59.999Z' })"), ['[build-logs] free build minutes: USED UP, they refresh on 2026-12-31T23:59:59.999Z', ...rest])
  const [first, ...others] = run('answer(null, 403)')
  assert.match(first, /^\[build-logs\] free build minutes: unknown, Cloudflare answered .*403/)
  assert.deepEqual(others, rest)
})

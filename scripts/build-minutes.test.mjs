import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ranMinutes, measure, level, report, keepIssue } from './build-minutes.mjs'

const NOW = Date.parse('2026-12-27T12:00:00Z')
const build = (id, minutes, o = {}) => ({ build_uuid: id, build_outcome: 'success', created_on: '2026-12-20T10:00:00Z', initializing_on: '2026-12-20T10:00:00Z', stopped_on: new Date(Date.parse('2026-12-20T10:00:00Z') + minutes * 60000).toISOString(), build_trigger_metadata: { branch: 'main' }, ...o })
// A pretend Cloudflare: lists by path, 50 a page, an Error is thrown, a missing path is a 404.
const cloudflare = (lists) => async (path) => {
  const [name, query] = path.split('?')
  const list = lists[name]
  if (list instanceof Error) throw list
  if (!Array.isArray(list)) return list ?? null
  const page = Number(new URLSearchParams(query).get('page'))
  return list.slice((page - 1) * 50, page * 50)
}

test('ranMinutes counts the run, not the wait in the queue, and nothing for a build that never started', () => {
  assert.equal(ranMinutes(build('a', 6, { created_on: '2026-12-20T08:00:00Z' })), 6)
  assert.equal(ranMinutes(build('a', 6, { build_outcome: 'skipped' })), 0)
  assert.equal(ranMinutes({ created_on: '2026-12-20T10:00:00Z', status: 'queued' }), 0)
  assert.equal(ranMinutes({ initializing_on: '2026-12-27T11:55:00Z', stopped_on: null }, NOW), 5, 'a running build counts until now')
  assert.equal(ranMinutes({ running_on: '2026-12-27T11:58:00Z' }, NOW), 2)
})

test('measure adds main and preview builds of this month over all pages, each build once, and names only registered projects', async () => {
  const branch = { build_trigger_metadata: { branch: 'claude/x' } }
  const found = await measure(cloudflare({
    '/builds/account/limits': { has_reached_build_minutes_limit: false },
    '/workers/workers': [{ id: 'g', name: 'game' }, { id: 'y', name: 'yland' }, { id: 's', name: 'a-private-worker' }, { id: 'n', name: 'never-built' }],
    '/builds/workers/g/builds': [...Array.from({ length: 60 }, (_, i) => build(`g${i}`, 1)), build('gone', 99, { created_on: '2026-11-30T23:59:59Z' })],
    '/builds/workers/g/previews': [{ preview_id: 'p1' }, { preview_id: 'p2' }],
    '/builds/workers/g/previews/p1/builds': [build('p1a', 10, branch), build('g0', 1)],
    '/builds/workers/g/previews/p2/builds': [build('p2a', 20, branch)],
    '/builds/workers/y/builds': [build('y1', 3), build('y2', 4, branch)],
    '/builds/workers/s/builds': [build('s1', 2)],
  }), ['game', 'yland'], NOW)
  assert.deepEqual(found, {
    month: '2026-12', reached: false, used: 99, unread: 0,
    rows: [{ name: 'game', builds: 62, main: 60, previews: 30 }, { name: 'yland', builds: 2, main: 3, previews: 4 }, { name: 'other Workers', builds: 1, main: 2, previews: 0 }],
  })
  assert.doesNotMatch(report(found), /private/)
})

test('measure says how many lists it could not read, and fails when it cannot read the Workers', async () => {
  const lists = { '/builds/account/limits': {}, '/workers/workers': [{ id: 'g', name: 'game' }], '/builds/workers/g/builds': new Error('500'), '/builds/workers/g/previews': new Error('500') }
  const found = await measure(cloudflare(lists), ['game'], NOW)
  assert.equal(found.unread, 2)
  assert.equal(found.reached, null)
  assert.match(report(found), /2 build lists could not be read/)
  await assert.rejects(measure(cloudflare({ ...lists, '/workers/workers': new Error('403') }), ['game'], NOW), /403/)
})

test('level warns at half and at 80 percent, and Cloudflare saying the limit is reached wins over a low sum', () => {
  assert.equal(level({ reached: false, used: 1499 }), null)
  assert.equal(level({ reached: false, used: 1500 }), 'half used')
  assert.equal(level({ reached: null, used: 2400 }), 'almost used up')
  assert.equal(level({ reached: true, used: 10 }), 'used up')
})

test('keepIssue opens one issue, renames it when the level changes, closes it in the new month and trusts only its own', async () => {
  const issues = [{ number: 1, title: 'build-minutes: half used (2026-12)', state: 'open', user: { login: 'someone' } }]
  const writes = []
  const gh = async (path, method = 'GET', body) => {
    if (method === 'GET') return issues.filter((i) => i.state === 'open')
    writes.push(`${method} ${path.replace('repos/o/r/', '')}`)
    if (path.endsWith('/issues')) { issues.push({ number: 2, state: 'open', user: { login: 'github-actions[bot]' }, ...body }); return issues.at(-1) }
    if (method === 'PATCH') Object.assign(issues[1], body)
    return {}
  }
  const run = (o) => keepIssue(gh, 'o/r', { month: '2026-12', reached: false, rows: [], unread: 0, ...o })
  assert.equal(await run({ used: 100 }), 'nothing to do')
  assert.equal(await run({ used: 1600 }), 'opened #2')
  assert.equal(await run({ used: 1700 }), '#2 already says so')
  assert.equal(await run({ used: 2500 }), '#2 now says almost used up')
  assert.equal(issues[1].title, 'build-minutes: almost used up (2026-12)')
  for (const used of [0, 1600]) assert.equal(await run({ used, unread: 3 }), '#2 already says so', 'a lower sum in the same month never calls the warning off')
  assert.equal(await run({ used: 5, month: '2027-01' }), 'closed #2')
  assert.deepEqual(writes, ['POST issues', 'PATCH issues/2', 'POST issues/2/comments', 'PATCH issues/2'])
  assert.equal(issues[0].state, 'open')
})

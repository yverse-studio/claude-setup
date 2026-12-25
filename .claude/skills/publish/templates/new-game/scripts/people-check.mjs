// Looks at the people of a built 3D game the way a player does, on the page he plays (a preview or live url): films the nearest ones from the side and
// measures five things a player sees at once: feet in the ground, a speaker who looks away, a walk that slides or has stiff legs, a body through a wall,
// a crowd of statues. Needs no hook in the game beyond ?paused=1 / advanceTime (scripts/play.mjs).
// Usage: npm run people -- [url] [--query "chapter=x&spot=y"] [--seconds 20] [--walk "x,z" | --play] [--reach 14] [--game test/game.mjs] [--out .people]
//   --walk holds one direction, --play lets the bot of test/game.mjs walk. Run it once per place where people are, and once beside someone who speaks.
//   test/game.mjs may export talkers(state): [{ x, z, says, name?, r? }], who speaks to the player now and where he stands in the drawn world
//   (name: part of his mesh or group name, r: how far from x, z he may be drawn, 1 m if left out).
// Writes <out>/people.jpg (open it: one row per person, 8 pictures over 1.4 s, his faults above), people.json (the numbers) and tracks.json (every
// sample). Exit 1 on a fault, 2 when it could not look: neither is a pass.
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch, parseArgs, serve } from './lib.mjs'
import { crowdFault, personFaults } from './people-verdict.mjs'

const argv = process.argv.slice(2)
const flag = (name, or) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : or }
const query = flag('--query', ''), seconds = Number(flag('--seconds', 20)), walk = flag('--walk', '')?.split(',').map(Number), gameFile = flag('--game', 'test/game.mjs')
const play = argv.includes('--play'), reach = Number(flag('--reach', 14))
const { url, out: asked } = parseArgs(argv), out = argv.includes('--out') ? asked : '.people'
const { talkers = () => [], decide, stepMs = 100 } = existsSync(gameFile) ? await import(pathToFileURL(resolve(gameFile)).href) : {} // a file that is there and broken stops the run
const three = dirname(createRequire(join(process.cwd(), 'package.json')).resolve('three')) // the game's own three.js, build/
const STEP = 50, FILMED = 8, MOMENTS = 8, EVERY = 4, ALONE = 16 // ms a step; people on the sheet, pictures of each, steps between two pictures (0.2 s); people judged on standing still

// Before any game code: note each scene and renderer, draw only when asked, and put the page (and every iframe) on a clock this script moves.
const recorder = () => {
  const P = (window.__people = { scenes: [], last: new Map(), draw: true }), bus = new EventTarget()
  window.__THREE_DEVTOOLS__ = bus
  bus.addEventListener('observe', ({ detail: o }) => {
    if (o.isScene) P.scenes.push(o)
    else if (typeof o.render === 'function' && o.domElement) {
      const draw = o.render.bind(o)
      o.render = (scene, camera) => { if (scene?.isScene && camera) P.last.set(scene, { renderer: o, camera, draw }); if (P.draw) draw(scene, camera) }
    }
  })
  let now = null, queue = new Map(), id = 1e6
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window)
  performance.now = () => now ?? real()
  window.requestAnimationFrame = (f) => { if (now === null) return raf((t) => (now === null ? f(t) : queue.set(++id, f))); queue.set(++id, f); return id }
  window.cancelAnimationFrame = (n) => { queue.delete(n); caf(n) }
  P.hold = () => { now ??= real() }
  P.tick = (ms) => { now += ms; const due = [...queue.values()]; queue.clear(); for (const f of due) f(now) }
}

const { base, stop } = await serve(url)
const browser = await launch(), errors = []
let report
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(recorder)
  await page.route('**/__people/*', async (r) => {
    const name = new URL(r.request().url()).pathname.split('/').pop()
    if (name === 'own.js') return r.fulfill({ contentType: 'text/javascript', body: await readFile(join(import.meta.dirname, 'people-page.js'), 'utf8') }) // a page with its own three.js (import map) is read with that one
    const body = await readFile(name === 'page.js' ? join(import.meta.dirname, 'people-page.js') : join(three, name), 'utf8')
    await r.fulfill({ contentType: 'text/javascript', body: body.replace(/from ['"]three['"]/, "from './three.module.js'") })
  })
  await page.goto(`${base}${base.includes('?') ? '&' : '?'}seed=1&paused=1${query ? `&${query}` : ''}`)
  await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 120_000 })
  // the world is the frame whose drawn scene holds the most (the game page, or a 3D page in an iframe); wait until people stand in it
  const step = async (ms) => { await page.evaluate((ms) => window.advanceTime?.(ms), ms); for (const f of page.frames()) await f.evaluate((ms) => window.__people?.tick(ms), ms).catch(() => {}) }
  let world = null, why = 'no drawn scene'
  for (let i = 0; i < 40 && !world; i++) {
    await page.evaluate(() => window.advanceTime?.(16)); await page.waitForTimeout(700)
    for (const f of page.frames()) if (await f.evaluate(async () => { if (![...(window.__people?.last.keys() ?? [])].length) return false; const m = (window.__look ??= await import(new URL(`/__people/${document.querySelector('script[type=importmap]')?.textContent.includes('"three"') ? 'own' : 'page'}.js`, location.href).href)); return m.cast().length > 0 }).catch((e) => { why = String(e.message).split('\n')[0]; return false })) world = f
  }
  if (!world) throw new Error(`no person found in any drawn scene (${why})`)
  for (const f of page.frames()) await f.evaluate(() => { window.__people?.hold(); if (window.__people) window.__people.draw = false }).catch(() => {})
  const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text?.() ?? '{}'))
  if (walk?.length === 2) await page.evaluate(([x, z]) => window.__playInput?.(x, z), walk)
  await step(STEP); await world.evaluate((reach) => window.__look.begin({ reach }), reach)

  const frames = Math.round((seconds * 1000) / STEP), said = new Set()
  let filmed = [], alone = []
  for (let i = 0; i < frames; i++) {
    if (play && decide && i % Math.max(1, Math.round(stepMs / STEP)) === 0) { // the game's own bot walks the player on, so people are met, not only watched
      const move = decide(await state())
      if (Array.isArray(move)) await page.evaluate(([x, z, action, look]) => { window.__playInput?.(x, z); if (action) window.__playAction?.(action); if (look) window.__lookBy?.(...look) }, move)
    }
    await step(STEP)
    const who = talkers(await state()); who.forEach((w) => said.add(w.says))
    await world.evaluate(([dt, who]) => window.__look.sample(dt, who), [STEP / 1000, who])
    if (i === Math.floor(frames / 2)) {
      const all = (await world.evaluate(() => window.__look.cast())).filter((p) => p.d < 25)
      const near = (p) => who.some((w) => Math.hypot(w.x - p.x, w.z - p.z) < 0.8)
      const moved = new Map((await world.evaluate(() => window.__look.tracks().map((t) => [t.id, Math.hypot(t.frames.at(-1).x - t.frames[0].x, t.frames.at(-1).z - t.frames[0].z)]))))
      const rank = (p) => (near(p) ? 0 : (moved.get(p.id) ?? 0) > 0.3 ? 1 : 2)
      filmed = all.filter((p) => p.d < 14).sort((a, b) => rank(a) - rank(b) || b.seen - a.seen || a.d - b.d).slice(0, FILMED); alone = [...all].sort((a, b) => b.seen - a.seen || a.d - b.d).slice(0, ALONE)
    }
    const since = i - Math.floor(frames / 2), film = since >= 0 && since % EVERY === 0 && since / EVERY < MOMENTS, look = [0, 20, 50, 80].includes(since) // over 4 s, unevenly: a loop must not come round to the same pose each time
    if (film || look) {
      await world.evaluate(([film, alone]) => {
        const now = new Map(window.__look.cast().map((p) => [p.id, p]))
        for (const p of film) if (now.has(p.id)) window.__look.clip(now.get(p.id))
        for (const p of alone) if (now.has(p.id)) window.__look.still(now.get(p.id))
      }, [film ? filmed : [], look ? alone : []])
    }
  }
  const tracks = await world.evaluate(() => window.__look.tracks())
  const people = tracks.map((t) => ({ id: t.id, name: t.name, near: Math.min(...t.frames.map((f) => f.d)), faults: personFaults(t) }))
  const walked = new Map(tracks.map((t) => [t.id, t.frames.reduce((a, f, i) => a + (i && !f.jump ? Math.hypot(f.x - t.frames[i - 1].x, f.z - t.frames[i - 1].z) : 0), 0) > 0.5]))
  const moving = await world.evaluate((a) => a.map((p) => ({ id: p.id, kind: p.kind, change: window.__look.change(p.id) })), alone)
  const crowd = crowdFault(moving.map((m) => ({ ...m, walked: walked.get(m.id) ?? false })))
  const label = (p) => { const q = people.find((x) => x.id === p.id), f = [...(q?.faults ?? []), ...(crowd.statues?.includes(p.id) ? [{ says: 'stands like a statue' }] : [])]; return { id: p.id, bad: f.length > 0, label: `${p.name}, ${p.d.toFixed(1)} m: ${f.map((x) => x.says).join('; ') || 'nothing measured wrong'}` } }
  await mkdir(out, { recursive: true })
  if (filmed.length) await writeFile(join(out, 'people.jpg'), Buffer.from((await world.evaluate((rows) => window.__look.sheet(rows), filmed.map(label))).split(',')[1], 'base64'))
  const faults = [...people.flatMap((p) => p.faults.map((f) => ({ ...f, who: p.name, id: p.id }))), ...(crowd.fault ? [crowd.fault] : [])]
  report = { url: base, query, seconds, watched: people.length, said: [...said], walkers: [...walked.values()].filter(Boolean).length, crowd: { judged: moving.length, share: crowd.share }, faults, moving, people, errors }
  await writeFile(join(out, 'people.json'), JSON.stringify(report, null, 1))
  await writeFile(join(out, 'tracks.json'), JSON.stringify(tracks))
} catch (e) { console.error(`people-check: could not look: ${String(e.stack ?? e)}`, errors); process.exitCode = 2 } finally { await browser.close(); stop() }
if (report) {
  console.log(`people-check: ${report.watched} people watched for ${seconds} s, ${report.walkers} walked, ${report.said.length} lines spoken. Sheet: ${join(out, 'people.jpg')}`)
  if (!report.said.length) console.log('people-check: nobody spoke, so nobody was judged on looking at the player (export talkers(state) from test/game.mjs, or start at a spot where someone speaks)')
  for (const f of report.faults) console.log(`FAULT ${f.fault}: ${f.who ? `${f.who} ` : ''}${f.says}`)
  if (report.faults.length) process.exitCode = 1
}

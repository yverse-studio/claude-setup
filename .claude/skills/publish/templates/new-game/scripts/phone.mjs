// Boots the game on a phone profile (Playwright devices['iPhone 13']) and prints the three lines a game PR's gate verdict states:
// WebGL up, first frame drawn, no console error / fps over 10 s of walking / first-load MB.
// Usage: npm run phone -- [url] [--streaming "<plan for what loads after first play>"] [--max-mb 20] [--min-fps 20]
// Run one at a time: the fps floor is for a quiet machine (SwiftShader, no GPU). No url: builds, then serves dist/. Fails (exit 1) on any problem listed by scripts/phone-verdict.mjs, also when the boot itself fails.
import { devices } from 'playwright-core'
import { serve, parseArgs, launch } from './lib.mjs'
import { phoneProblems, loadMB, distinctColours, moved, BUDGET_MB, FPS_FLOOR } from './phone-verdict.mjs'

const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : undefined }
const streaming = flag('--streaming') ?? '', maxMB = Number(flag('--max-mb') ?? BUDGET_MB), minFps = Number(flag('--min-fps') ?? FPS_FLOOR)
const { url } = parseArgs(argv)
const { base, stop } = await serve(url)
const browser = await launch()
const errors = []
const result = { device: 'iPhone 13', webgl: false, firstFrame: false, walked: false, fps: undefined, firstLoadMB: undefined, unread: 0, errors }
try {
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' }) // a worker's own fetches would hide the load
  // Record the WebGL context the game itself asks for (asking for one here would create it): up = one exists and is not lost.
  await context.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      const ctx = get.call(this, type, ...rest)
      if (ctx && /webgl/.test(type)) (window.__phoneGls ??= []).push(ctx)
      return ctx
    }
  })
  const page = await context.newPage()
  const pending = [] // the sizes are read after the transfer ends, never from response bodies (a big body is evicted and counts 0)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text()))
  page.on('requestfinished', (r) => pending.push(r.sizes().then((s) => s.responseBodySize, () => NaN)))
  await page.goto(`${base}${base.includes('?') ? '&' : '?'}seed=1`)
  await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 60_000 })
  const sizes = await Promise.all(pending) // what a player waits for: everything finished up to the ready flag
  Object.assign(result, { firstLoadMB: loadMB(sizes).mb, unread: loadMB(sizes).unread })
  result.webgl = await page.evaluate(() => (window.__phoneGls ?? []).some((g) => !g.isContextLost()))
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  // First frame: a screenshot of the game's own canvas alone. The canvas is the largest on-screen one among the recorded WebGL contexts
  // (a probe or minimap context made later is not the game, not the first <canvas> in the DOM) and is pinned over the whole viewport
  // with inline !important styles, wrapper transforms undone, page backgrounds off and its own border, radius and background stripped:
  // no wrapper, rotation, scale or page background can reach the shot (gate rounds of #860). Sampled in 24 x 24 cells with the outer
  // ring skipped (distinctColours); one colour is a clear, not a frame.
  const gl = await page.evaluateHandle(() => (window.__phoneGls ?? []).map((g) => g.canvas).filter((c) => c.isConnected)
    .sort((a, b) => { const r = (c) => c.getBoundingClientRect(); return r(b).width * r(b).height - r(a).width * r(a).height })[0])
  const canvas = gl.asElement()
  const saved = await canvas?.evaluate((n) => {
    const old = n.getAttribute('style')
    n.setAttribute('data-phone-canvas', '')
    const pin = { visibility: 'visible', position: 'fixed', inset: '0', width: '100vw', height: '100vh', margin: '0', 'max-width': 'none', 'max-height': 'none', 'z-index': '2147483647', opacity: '1', border: '0', 'border-radius': '0', background: 'none', outline: '0', 'box-shadow': 'none', transform: 'none', translate: 'none', rotate: 'none', scale: 'none', transition: 'none', animation: 'none', 'object-fit': 'fill', padding: '0', 'clip-path': 'none', mask: 'none', filter: 'none', 'box-sizing': 'border-box' }
    for (const [k, v] of Object.entries(pin)) n.style.setProperty(k, v, 'important')
    return old
  })
  const style = await page.addStyleTag({ content: '* { visibility: hidden !important; transform: none !important; rotate: none !important; scale: none !important; translate: none !important; transition: none !important; animation: none !important; will-change: auto !important; contain: none !important; filter: none !important; perspective: none !important; clip-path: none !important; mask: none !important; backdrop-filter: none !important } html, body { background: none !important }' })
  // fail closed: a canvas that does not cover the viewport lets page background into the shot, so no shot is taken
  const covers = await canvas?.evaluate((n) => { const r = n.getBoundingClientRect(); return r.left <= 0.5 && r.top <= 0.5 && r.right >= document.documentElement.clientWidth - 0.5 && r.bottom >= document.documentElement.clientHeight - 0.5 })
  if (canvas && !covers) result.covered = false
  const shot = canvas && covers ? await page.screenshot().catch(() => null) : null
  await style.evaluate((n) => n.remove())
  await canvas?.evaluate((n, old) => { n.removeAttribute('data-phone-canvas'); old ? n.setAttribute('style', old) : n.removeAttribute('style') }, saved)
  const samples = shot ? await page.evaluate(async (b64) => {
    const img = new Image()
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = `data:image/png;base64,${b64}` })
    const c = document.createElement('canvas'); c.width = c.height = 24
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 24, 24)
    const d = g.getImageData(0, 0, 24, 24).data, out = []
    for (let i = 0; i < d.length; i += 4) out.push(`${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`)
    return out
  }, shot.toString('base64')) : []
  result.firstFrame = distinctColours(samples) > 1
  const text = () => page.evaluate(() => window.render_game_to_text?.())
  const before = await text()
  result.fps = await page.evaluate(() => new Promise((resolve) => {
    window.__playInput?.(1, 0) // walk: hold one direction for the whole run
    let frames = 0
    const t0 = performance.now()
    const tick = () => {
      frames++
      if (performance.now() - t0 < 10_000) requestAnimationFrame(tick)
      else resolve(Math.round((frames / ((performance.now() - t0) / 1000)) * 10) / 10)
    }
    requestAnimationFrame(tick)
  }))
  result.walked = moved(before, await text())
} catch (e) {
  errors.push(`boot failed: ${String(e.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
  stop()
}

const problems = phoneProblems(result, { maxMB, minFps, streaming })
console.log(JSON.stringify({ ...result, streaming: streaming || undefined, maxMB: maxMB === BUDGET_MB ? undefined : maxMB, minFps: minFps === FPS_FLOOR ? undefined : minFps, problems })) // a changed budget or floor is named, so a verdict cannot hide a loosened bar
if (problems.length) process.exit(1)

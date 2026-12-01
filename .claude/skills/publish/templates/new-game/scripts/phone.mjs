// Boots the game on a phone profile (Playwright devices['iPhone 13']) and prints the three lines a game PR's gate verdict states:
// WebGL up, first frame drawn, no console error / fps over 10 s of walking / first-load MB.
// Usage: npm run phone -- [url] [--streaming "<plan for what loads after first play>"] [--max-mb 20] [--min-fps 20]
// No url: builds, then serves dist/. Fails (exit 1) on any problem listed by scripts/phone-verdict.mjs, also when the boot itself fails.
import { devices } from 'playwright-core'
import { serve, parseArgs, launch } from './lib.mjs'
import { phoneProblems, loadMB, BUDGET_MB, FPS_FLOOR, BLANK_PNG_BYTES } from './phone-verdict.mjs'

const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : undefined }
const streaming = flag('--streaming') ?? '', maxMB = Number(flag('--max-mb') ?? BUDGET_MB), minFps = Number(flag('--min-fps') ?? FPS_FLOOR)
const { url } = parseArgs(argv)
const { base, stop } = await serve(url)
const browser = await launch()
const errors = []
const result = { device: 'iPhone 13', webgl: false, firstFrame: false, walked: false, fps: undefined, firstLoadMB: undefined, unread: 0, errors }
try {
  const page = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage()
  const pending = [] // the sizes are read after the transfer ends, never from response bodies (a big body is evicted and counts 0)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text()))
  page.on('requestfinished', (r) => pending.push(r.sizes().then((s) => s.responseBodySize, () => NaN)))
  await page.goto(`${base}${base.includes('?') ? '&' : '?'}seed=1`)
  await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 60_000 })
  const sizes = await Promise.all(pending) // what a player waits for: everything finished up to the ready flag
  Object.assign(result, { firstLoadMB: loadMB(sizes).mb, unread: loadMB(sizes).unread })
  result.webgl = await page.evaluate(() => {
    const c = document.querySelector('canvas')
    const gl = c && (c.getContext('webgl2') || c.getContext('webgl'))
    return !!gl && !gl.isContextLost()
  })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const shot = await page.screenshot() // a flat screenshot is no frame: the canvas must show something
  result.firstFrame = (await page.evaluate(() => { const c = document.querySelector('canvas'); return !!c && c.width > 0 && c.height > 0 })) && shot.length > BLANK_PNG_BYTES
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
  result.walked = before !== undefined && before !== (await text())
} catch (e) {
  errors.push(`boot failed: ${String(e.message ?? e).split('\n')[0]}`)
} finally {
  await browser.close()
  stop()
}

const problems = phoneProblems(result, { maxMB, minFps, streaming })
console.log(JSON.stringify({ ...result, streaming: streaming || undefined, problems }))
if (problems.length) process.exit(1)

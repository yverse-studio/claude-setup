// Boots the game on a phone profile (Playwright devices['iPhone 13']) and prints the three lines a game PR's gate verdict states:
// WebGL up, first frame drawn, no console error / fps over 10 s of walking / first-load MB.
// Usage: npm run phone -- [url] [--streaming "<plan for what loads after first play>"] [--max-mb 20] [--min-fps 20]
// No url: builds, then serves dist/. Fails (exit 1) on any problem listed by scripts/phone-verdict.mjs.
import { chromium, devices } from 'playwright-core'
import { serve, parseArgs } from './lib.mjs'
import { phoneProblems, BUDGET_MB, FPS_FLOOR } from './phone-verdict.mjs'

const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : undefined }
const streaming = flag('--streaming') ?? '', maxMB = Number(flag('--max-mb') ?? BUDGET_MB), minFps = Number(flag('--min-fps') ?? FPS_FLOOR)
const { url } = parseArgs(argv)
const { base, stop } = await serve(url)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const context = await browser.newContext({ ...devices['iPhone 13'] })
const page = await context.newPage()
const errors = []
let bytes = 0
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && !m.text().includes('404') && errors.push(m.text()))
page.on('response', async (r) => { try { bytes += (await r.body()).length } catch { /* redirects and aborted requests have no body */ } })

await page.goto(`${base}${base.includes('?') ? '&' : '?'}seed=1`)
await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 60_000 })
const { webgl, firstFrame } = await page.evaluate(async () => {
  const canvas = document.querySelector('canvas')
  const gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl'))
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return { webgl: !!gl && !gl.isContextLost(), firstFrame: !!canvas && canvas.width > 0 && canvas.height > 0 }
})
const firstLoadMB = Math.round((bytes / 1e6) * 10) / 10 // counted up to the ready flag: what a player waits for
const fps = await page.evaluate(() => new Promise((resolve) => {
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
await browser.close()
stop()

const result = { device: 'iPhone 13', webgl, firstFrame, fps, firstLoadMB, errors }
const problems = phoneProblems(result, { maxMB, minFps, streaming })
console.log(JSON.stringify({ ...result, streaming: streaming || undefined, problems }))
if (problems.length) process.exit(1)

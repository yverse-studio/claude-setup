// Run: node --test test/browser/phone-frame.fixtures.mjs   (needs playwright-core and Chromium; claude-setup CI installs both, #861)
// Not named *.test.mjs and kept in test/browser/ on purpose: a generated game's `node --test test/*.test.mjs` and vitest must not pick it up (no Chromium in a game's CI or Workers Builds).
// Real-Chromium fixtures for scripts/phone-frame.mjs: a blank WebGL canvas must read as one colour and a drawn one as several,
// whatever wraps, rotates, styles or sits behind it. A fixture that cannot launch fails the run, nothing is skipped.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, devices } from 'playwright-core'
import { firstFrame, GL_RECORDER } from '../../scripts/phone-frame.mjs'
import { distinctColours } from '../../scripts/phone-verdict.mjs'

const fallback = '/opt/pw-browsers/chromium'
const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(fallback) ? fallback : undefined)
let browser
before(async () => {
  browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
})
after(() => browser?.close())

// WebGL scene: blank = one clear colour, drawn = left half red, right half green via scissor clears.
const scene = (drawn, id = 'game') => `<canvas id="${id}" width="390" height="844"></canvas><script>
  const gl = document.getElementById('${id}').getContext('webgl'); gl.clearColor(0.1, 0.2, 0.9, 1); gl.clear(gl.COLOR_BUFFER_BIT)
  ${drawn ? "gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 195, 844); gl.clearColor(1, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.scissor(195, 0, 195, 844); gl.clearColor(0, 1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT)" : ''}
</script>`
const page = (css, inner) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#f0f;} ${css}</style>${inner}`

// name -> [css, html builder (drawn) => markup]; every layout runs blank and drawn.
const LAYOUTS = {
  plain: ['canvas{display:block}', (d) => scene(d)],
  'fixed full-screen canvas': ['canvas{position:fixed;inset:0;width:100vw;height:100vh}', (d) => scene(d)],
  'small centred canvas over a coloured page': ['canvas{display:block;width:120px;height:120px;margin:100px auto}', (d) => scene(d)],
  'rotated wrapper (forced landscape)': ['.w{position:fixed;inset:0;transform:rotate(90deg) translateY(-100%);transform-origin:top left;width:100vh;height:100vw;background:#ff0}canvas{width:100%;height:100%}', (d) => `<div class="w">${scene(d)}</div>`],
  'scale-to-fit wrapper': ['.w{transform:scale(.5);transform-origin:0 0;background:#0ff}canvas{display:block}', (d) => `<div class="w">${scene(d)}</div>`],
  'will-change wrapper': ['.w{will-change:transform;background:#f80;margin:60px 0 0 40px;width:200px}canvas{display:block;width:200px;height:300px}', (d) => `<div class="w">${scene(d)}</div>`],
  'contain wrapper': ['.w{contain:paint;background:#f80;margin:60px 0 0 40px;width:200px}canvas{display:block;width:200px;height:300px}', (d) => `<div class="w">${scene(d)}</div>`],
  'filter wrapper': ['.w{filter:saturate(1.2);background:#08f;margin:60px 0 0 40px;width:200px}canvas{display:block;width:200px;height:300px}', (d) => `<div class="w">${scene(d)}</div>`],
  'canvas with border, radius, background and shadow': ['canvas{display:block;border:12px solid #f00;border-radius:30px;background:#0f0;box-shadow:0 0 40px #00f}', (d) => scene(d)],
  'object-fit canvas': ['canvas{display:block;width:100vw;height:100vh;object-fit:contain;background:#f0f}', (d) => scene(d)],
  'transition and animation on the wrapper': ['.w{transition:opacity 5s;animation:f 5s;background:#fa0}@keyframes f{from{opacity:.1}to{opacity:1}}canvas{display:block}', (d) => `<div class="w">${scene(d)}</div>`],
  'a second, smaller probe context made later': ['canvas{display:block}', (d) => `${scene(d)}<canvas id="probe" width="8" height="8" style="position:fixed;top:0;left:0"></canvas><script>const p=document.getElementById('probe').getContext('webgl');p.clearColor(1,1,0,1);p.clear(p.COLOR_BUFFER_BIT)</script>`],
}

async function read(markup) {
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' })
  try {
    await context.addInitScript(GL_RECORDER)
    const p = await context.newPage()
    await p.setContent(markup)
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const r = await firstFrame(p)
    return { ...r, colours: distinctColours(r.samples) }
  } finally { await context.close() }
}

for (const [name, [css, build]] of Object.entries(LAYOUTS)) {
  test(`blank canvas reads as no frame: ${name}`, async () => {
    const r = await read(page(css, build(false)))
    assert.ok(r.hasCanvas, 'the game canvas is found')
    assert.ok(r.covered, 'the pinned canvas covers the viewport')
    assert.ok(r.samples.length > 0, 'a shot was taken')
    assert.equal(r.colours, 1, 'one colour is a clear, not a frame, page background must not leak in')
  })
  test(`drawn canvas reads as a frame: ${name}`, async () => {
    const r = await read(page(css, build(true)))
    assert.ok(r.covered)
    assert.ok(r.colours > 1, `drawn pixels give more than one colour, got ${r.colours}`)
  })
}

test('no WebGL canvas at all gives no shot and no canvas', async () => {
  const r = await read(page('', '<canvas id="c2d" width="50" height="50"></canvas><script>document.getElementById("c2d").getContext("2d").fillRect(0,0,50,50)</script>'))
  assert.equal(r.hasCanvas, false)
  assert.deepEqual(r.samples, [])
})

test('the page is left as it was: style attribute and marker are restored', async () => {
  const context = await browser.newContext({ ...devices['iPhone 13'] })
  try {
    await context.addInitScript(GL_RECORDER)
    const p = await context.newPage()
    await p.setContent(page('', scene(true).replace('<canvas ', '<canvas style="opacity:.5" ')))
    await firstFrame(p)
    assert.equal(await p.evaluate(() => document.getElementById('game').getAttribute('style')), 'opacity:.5')
    assert.equal(await p.evaluate(() => document.getElementById('game').hasAttribute('data-phone-canvas')), false)
  } finally { await context.close() }
})

test('a canvas that cannot cover the viewport fails closed: no shot, covered false', async () => {
  const r = await read(page('canvas{display:none}', scene(true)))
  assert.equal(r.hasCanvas, true)
  assert.equal(r.covered, false)
  assert.deepEqual(r.samples, [])
})

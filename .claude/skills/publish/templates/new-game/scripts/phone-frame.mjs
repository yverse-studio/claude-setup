// The first-frame read of scripts/phone.mjs, a function of a page so test/browser/phone-frame.fixtures.mjs can run it on fixtures in real Chromium (#861).
// Expects the game's WebGL contexts recorded in window.__phoneGls (phone.mjs adds that init script).
export const GL_RECORDER = () => {
  const get = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const ctx = get.call(this, type, ...rest)
    if (ctx && /webgl/.test(type)) (window.__phoneGls ??= []).push(ctx)
    return ctx
  }
}

// Returns { samples, covered, hasCanvas }: samples are 24 x 24 cells of the shot ([] when no shot was taken), covered is false
// when the canvas did not cover the viewport (no shot then).
export async function firstFrame(page) {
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
  return { samples, covered: !canvas || !!covers, hasCanvas: !!canvas }
}

// The verdict of scripts/phone.mjs, kept pure so test/phone-verdict.test.mjs can pin it (claude-setup gate.md, Phone and budget).
export const BUDGET_MB = 20 // first-load budget (game-3d, Asset budgets)
export const FPS_FLOOR = 20 // lowest fps over 10 s of walking on the phone profile (iPhone 13 in SwiftShader, so a floor, not a target)

// A frame is drawn when the canvas shows more than one colour (a flat canvas is a clear, not a frame); the colours are
// sampled by phone.mjs from a screenshot of the game's canvas alone, HUD hidden, in side x side cells. The outer `inset` cells
// are skipped: a border or a rounded corner tints the edge of a blank canvas, never its middle (phone.mjs pins the canvas over the viewport, so a wrapper or rotation adds no page background to the shot).
export const distinctColours = (samples, side = 24, inset = 3) =>
  new Set(samples.filter((_, i) => { const r = Math.floor(i / side), c = i % side; return r >= inset && r < side - inset && c >= inset && c < side - inset })).size

// Walking moved the player: compare the `player` of render_game_to_text before and after, else the whole text.
export function moved(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string') return false
  try {
    const a = JSON.parse(before), b = JSON.parse(after)
    if (a && b && 'player' in a && 'player' in b) return JSON.stringify(a.player) !== JSON.stringify(b.player)
  } catch { /* not JSON: compare the text */ }
  return before !== after
}

// First-load MB from the sizes of every finished request (request.sizes().responseBodySize: the transfer size the budget means).
// A size that could not be read counts as a failure, never as 0 MB.
export function loadMB(sizes) {
  const ok = sizes.filter((n) => Number.isFinite(n) && n >= 0) // a negative size (cache hit, service worker) is no measurement
  return { mb: Math.round((ok.reduce((a, b) => a + b, 0) / 1e6) * 10) / 10, unread: sizes.length - ok.length }
}

// result: { webgl, firstFrame, walked, fps, firstLoadMB, unread, errors[] }; opts: { maxMB, minFps, streaming } (streaming: the plan that
// loads the rest after first play, a non-empty text; a first load over budget without it fails).
export function phoneProblems(result, { maxMB = BUDGET_MB, minFps = FPS_FLOOR, streaming = '' } = {}) {
  const out = []
  if (!result.webgl) out.push('WebGL is not up on the phone profile')
  if (result.covered === false) out.push('the game canvas could not be pinned over the viewport (an iframe, or a wrapper that contains fixed children), so the first frame was not read')
  else if (!result.firstFrame) out.push('no first frame drawn')
  if (result.walked === false) out.push('nothing moved while walking: no __playInput / render_game_to_text hook, a menu or an ended round, so the fps is not a walking fps')
  if (result.unread > 0) out.push(`${result.unread} response sizes could not be read: the first-load MB is not measured`)
  for (const e of result.errors ?? []) out.push(`console error: ${e}`)
  if (!(result.fps >= minFps)) out.push(`${result.fps} fps over 10 s of walking, floor is ${minFps}`)
  if (!(result.firstLoadMB <= maxMB) && !streaming.trim()) out.push(`first load ${result.firstLoadMB} MB is over ${maxMB} MB and no --streaming "<plan>" says what loads after first play`)
  return out
}

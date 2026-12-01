// The verdict of scripts/phone.mjs, kept pure so test/phone-verdict.test.mjs can pin it (claude-setup gate.md, Phone and budget).
export const BUDGET_MB = 20 // first-load budget (game-3d, Asset budgets)
export const FPS_FLOOR = 20 // lowest fps over 10 s of walking on the phone profile (iPhone 13 in SwiftShader, so a floor, not a target)

// result: { webgl, firstFrame, fps, firstLoadMB, errors[] }; opts: { maxMB, minFps, streaming } (streaming: the plan that
// loads the rest after first play, a non-empty text; a first load over budget without it fails).
export function phoneProblems(result, { maxMB = BUDGET_MB, minFps = FPS_FLOOR, streaming = '' } = {}) {
  const out = []
  if (!result.webgl) out.push('WebGL is not up on the phone profile')
  if (!result.firstFrame) out.push('no first frame drawn')
  for (const e of result.errors ?? []) out.push(`console error: ${e}`)
  if (!(result.fps >= minFps)) out.push(`${result.fps} fps over 10 s of walking, floor is ${minFps}`)
  if (!(result.firstLoadMB <= maxMB) && !streaming.trim()) out.push(`first load ${result.firstLoadMB} MB is over ${maxMB} MB and no --streaming "<plan>" says what loads after first play`)
  return out
}

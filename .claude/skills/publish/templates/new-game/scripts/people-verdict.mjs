// What the numbers of people-check.mjs mean. Pure, so test/people-verdict.test.mjs can hold every rule against a made-up person.
// Each limit is absolute (against the drawn ground, the player's eye, the walls), never relative to the person himself: a check that measured each
// foot against its own lowest point passed people who stood ankle-deep in the road (vacation-game, 2026-12-23).
export const LIMITS = {
  sinkM: 0.02, floatM: 0.05, // sole under or over the drawn ground
  gazeDeg: 35, gazeAfterS: 1, glanceS: 0.4, // who speaks to you has his face turned to you a second after he starts
  walkMps: 0.25, kneeDeg: 30, slideMps: 0.25, // a walking knee bends about 60 degrees; a planted foot stays where it is
  statue: 0.08, statueShare: 0.33, // under 8 % of his outline changes in 4 s (a baked figure that only sways reaches 5 %); more than a third of the people like that
}
const sorted = (a) => [...a].sort((x, y) => x - y)
export const quantile = (a, q) => (a.length ? sorted(a)[Math.min(a.length - 1, Math.floor(q * a.length))] : null)
const r2 = (n) => Math.round(n * 100) / 100

/** One person's track from people-page.js `tracks()`: { id, name, frames }. Returns [{ fault, says }]. */
export function personFaults({ frames }, L = LIMITS) {
  const out = []
  const gap = frames.filter((f) => f.ground !== null).map((f) => f.low - f.ground), mid = quantile(gap, 0.5)
  if (mid !== null && mid < -L.sinkM) out.push({ fault: 'feet', says: `soles ${r2(-mid * 100)} cm under the ground` })
  if (mid !== null && mid > L.floatM) out.push({ fault: 'feet', says: `soles ${r2(mid * 100)} cm over the ground` })

  // the first second is his to turn round in; after it he may glance away, but not for longer than a glance
  let since = null, away = null, worst = null
  for (const f of frames) {
    if (!f.talks || f.gaze == null) { since = away = null; continue }
    since ??= f.t
    if (f.t - since < L.gazeAfterS || f.gaze <= L.gazeDeg) { away = null; continue }
    away ??= { from: f.t, deg: 0 }; away.deg = Math.max(away.deg, f.gaze); away.s = f.t - away.from
    if (away.s >= L.glanceS && (!worst || away.s > worst.s)) worst = { ...away }
  }
  if (worst) out.push({ fault: 'gaze', says: `speaks to you with his face up to ${Math.round(worst.deg)} degrees away for ${r2(worst.s)} s` })

  const walk = [], slide = [], low = [0, 1].map((k) => Math.min(...frames.map((f) => f.feet[k][1])))
  let path = 0
  frames.forEach((f, i) => {
    const o = frames[i - 1]; if (!o || f.jump) return
    const dt = f.t - o.t, step = Math.hypot(f.x - o.x, f.z - o.z)
    if (step / dt < L.walkMps) return
    path += step; walk.push(f)
    f.feet.forEach((p, k) => { const q = o.feet[k]; if (p[1] < low[k] + 0.02 && q[1] < low[k] + 0.02) slide.push(Math.hypot(p[0] - q[0], p[2] - q[2]) / dt) })
  })
  if (path > 1) {
    const bend = [0, 1].map((k) => walk.map((f) => f.knee[k]).filter((x) => x !== null)).filter((a) => a.length).map((a) => quantile(a, 0.95) - quantile(a, 0.05))
    if (bend.length && Math.min(...bend) < L.kneeDeg) out.push({ fault: 'gait', says: `walks on stiff legs: the knee bends ${Math.round(Math.min(...bend))} degrees` })
    const s = quantile(slide, 0.5)
    if (s !== null && slide.length >= 6 && s > L.slideMps) out.push({ fault: 'gait', says: `the planted foot slides ${r2(s)} m/s` })
  }
  const wall = frames.find((f) => f.wall)
  if (wall) out.push({ fault: 'wall', says: `walks through ${wall.wall} at ${r2(wall.x)}, ${r2(wall.z)}` })
  return out
}

/** moving: [{ id, change, walked }] for the people filmed alone. Share of statues; null when nobody could be judged. */
export function crowdFault(moving, L = LIMITS) {
  const judged = moving.filter((m) => m.change !== null || m.walked)
  if (judged.length < 4) return { statues: null, share: null, fault: null }
  const statues = judged.filter((m) => !m.walked && m.change < L.statue), share = statues.length / judged.length
  return { statues: statues.map((m) => m.id), share: r2(share), fault: share > L.statueShare ? { fault: 'frozen', says: `${statues.length} of ${judged.length} people stand like statues` } : null }
}

// Runs inside the page (scripts/people-check.mjs serves it with the game's own three.js): finds every person the game draws, films them from the side
// and measures what a player sees. It needs no hook in the game: three.js announces each scene and renderer to window.__THREE_DEVTOOLS__, also in a
// minified live build. All of it reads the drawn result (bones in the world, meshes in the scene), never the game's own rules: the rules can be right
// while the picture is wrong.
import * as THREE from 'three'

const BONE = {
  head: /(^|[_ :.-])head$/i,
  foot: { l: /(left|(^|[_ .-])l)[_ .-]*foot$|foot[_.-]l$/i, r: /(right|(^|[_ .-])r)[_ .-]*foot$|foot[_.-]r$/i },
  toe: { l: /(left|(^|[_ .-])l)[_ .-]*(toe|toe0|toebase|toes)$|(ball|toe)[_.-]l$/i, r: /(right|(^|[_ .-])r)[_ .-]*(toe|toe0|toebase|toes)$|(ball|toe)[_.-]r$/i },
  knee: { l: /(left|(^|[_ .-])l)[_ .-]*(calf|leg|lowerleg|shin)$|(calf|shin)[_.-]l$/i, r: /(right|(^|[_ .-])r)[_ .-]*(calf|leg|lowerleg|shin)$|(calf|shin)[_.-]r$/i },
  hip: { l: /(left|(^|[_ .-])l)[_ .-]*(thigh|upleg|upperleg)$|thigh[_.-]l$/i, r: /(right|(^|[_ .-])r)[_ .-]*(thigh|upleg|upperleg)$|thigh[_.-]r$/i },
}
const v = () => new THREE.Vector3(), at = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)
const shown = (o) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true }
const deg = (rad) => (rad * 180) / Math.PI

/** The scene with the most in it, the renderer that draws it, and the camera it was last drawn with (people-check's init script records them). */
export function stage() {
  const { scenes, last } = globalThis.__people
  const size = (s) => { let n = 0; s.traverse(() => n++); return n }
  const scene = scenes.filter((s) => last.has(s)).sort((a, b) => size(b) - size(a))[0]
  return scene ? { scene, ...last.get(scene) } : null
}

/** Every drawn person with bones: his skeleton's meshes and the bones the checks read. The rest pose says which way his head looks. */
function skinned(scene) {
  const by = new Map()
  scene.traverse((o) => { if (o.isSkinnedMesh && shown(o)) { const k = o.skeleton.bones[0]; if (!by.has(k)) by.set(k, []); by.get(k).push(o) } })
  const out = []
  for (const [key, meshes] of by) {
    const sk = meshes[0].skeleton, find = (re) => sk.bones.find((b) => re.test(b.name))
    const side = (part) => ({ l: find(BONE[part].l), r: find(BONE[part].r) })
    let path = ''; for (let n = meshes[0]; n; n = n.parent) path += ` ${n.name}`
    const p = { id: key.uuid, name: meshes[0].name, path, meshes, head: find(BONE.head), foot: side('foot'), toe: side('toe'), knee: side('knee'), hip: side('hip') }
    if (!p.head || !p.foot.l || !p.foot.r) continue // not a person (a cat, a flag)
    const bind = (b) => sk.boneInverses[sk.bones.indexOf(b)].clone().invert(), bp = (b) => v().setFromMatrixPosition(bind(b))
    if (p.toe.l && p.toe.r) {
      const up = bp(p.head).sub(bp(p.foot.l).add(bp(p.foot.r)).multiplyScalar(0.5)).normalize()
      const fwd = bp(p.toe.l).sub(bp(p.foot.l)).add(bp(p.toe.r).sub(bp(p.foot.r))); fwd.addScaledVector(up, -fwd.dot(up)).normalize()
      p.look = fwd.applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(bind(p.head))).invert())
    }
    out.push(p)
  }
  return out
}

/** Every person drawn as an instance (a crowd): no bones to read, so he is judged by his picture. A person is 1.3 to 2.1 m high and under 1.4 m wide. */
function instanced(scene) {
  const out = [], M = new THREE.Matrix4()
  scene.traverse((o) => {
    if (!o.isInstancedMesh || !shown(o)) return
    const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox()
    const s = g.boundingBox.getSize(v()), n = g.attributes.position.count
    if (s.y < 1.3 || s.y > 2.1 || Math.max(s.x, s.z) > 1.4 || Math.min(s.x, s.z) < 0.15 || n < 400) return
    for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); M.premultiply(o.matrixWorld); if (Math.abs(M.determinant()) < 1e-6) continue; out.push({ id: `${o.uuid}:${i}`, name: o.name || 'instance', mesh: o, pos: v().setFromMatrixPosition(M) }) }
  })
  return out
}

/** Vertices of the shoes: the ones that hang on a foot or toe bone. Every fourth is enough for the sole. */
function soleOf(p) {
  if (p.sole) return p.sole
  p.sole = []
  for (const m of p.meshes) {
    const feet = new Set(m.skeleton.bones.flatMap((b, i) => ([BONE.foot.l, BONE.foot.r, BONE.toe.l, BONE.toe.r].some((re) => re.test(b.name)) ? [i] : [])))
    const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight, all = []
    for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0.5 && feet.has(si.getComponent(i, k))) { all.push(i); break }
    for (let k = 0; k < all.length; k += Math.max(1, Math.floor(all.length / 400))) p.sole.push([m, all[k]])
  }
  return p.sole
}
function lowest(p) { const q = v(); let y = Infinity; for (const [m, i] of soleOf(p)) { m.getVertexPosition(i, q).applyMatrix4(m.matrixWorld); y = Math.min(y, q.y) } return y }

const ray = new THREE.Raycaster()
/** Solid things only: what a body can stand on or bump into. No people, no see-through planes, no sprites. */
function solids(scene, people) {
  const skip = new Set(people.flatMap((p) => p.meshes ?? [p.mesh])), out = []
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || skip.has(o) || !shown(o)) return
    const m = Array.isArray(o.material) ? o.material[0] : o.material
    if (!m || m.isShaderMaterial || m.transparent || m.depthWrite === false) return
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere()
    out.push(o)
  })
  return out
}
function hits(from, to, list) {
  const d = to.clone().sub(from), L = d.length(); if (L < 1e-4) return null
  ray.set(from, d.divideScalar(L)); ray.near = 0; ray.far = L
  return ray.intersectObjects(list, false)[0] ?? null
}
/** Both ways round, because a one-sided wall is only hit from its front. */
const crossed = (a, b, list) => hits(a, b, list) ?? hits(b, a, list)
function groundAt(x, y, z, list) { return hits(new THREE.Vector3(x, y + 0.6, z), new THREE.Vector3(x, y - 1.5, z), list)?.point.y ?? null }

/** What he went through, in words a builder can search for: the nearest name up the tree, or the size of the mesh. */
function nameOf(o) { for (let n = o; n?.parent; n = n.parent) if (n.name) return n.name; const b = new THREE.Box3().setFromObject(o).getSize(v()); return `an unnamed mesh of ${b.toArray().map((x) => x.toFixed(1)).join(' x ')} m` }

let run = null
/** Starts a watch: people within `reach` metres of the eye. */
export function begin({ reach = 14 } = {}) {
  const s = stage(); if (!s) return null
  run = { reach, t: 0, tracks: new Map(), list: null, listAt: v().setScalar(1e9) }
  return true
}
const inView = (cam) => { const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); return (p) => f.intersectsSphere(new THREE.Sphere(p, 0.4)) }

/** One sample after the game moved `dt` seconds. talkers: [{ x, z, says }] in world metres, who speaks to the player now (test/game.mjs `talkers`). */
export function sample(dt, talkers = []) {
  const { scene, camera } = stage(), eye = at(camera), sees = inView(camera); run.t += dt
  scene.updateMatrixWorld(true)
  const bodies = skinned(scene).filter((p) => { p.at = at(p.foot.l).add(at(p.foot.r)).multiplyScalar(0.5); return Math.hypot(p.at.x - eye.x, p.at.z - eye.z) < run.reach })
  if (!run.list || eye.distanceTo(run.listAt) > 5) { run.all = solids(scene, [...skinned(scene), ...instanced(scene)]); run.listAt = eye.clone() }
  // a speaker is the one body nearest to where the game says he stands, never his neighbour
  const mouths = new Set(talkers.flatMap((w) => { const n = bodies.filter((p) => !w.name || `${p.name} ${p.path}`.includes(w.name)).map((p) => [Math.hypot(w.x - p.at.x, w.z - p.at.z), p.id]).sort((a, b) => a[0] - b[0])[0]; return n && n[0] < (w.r ?? 1) ? [n[1]] : [] }))
  for (const p of bodies) {
    let k = run.tracks.get(p.id)
    if (!k) run.tracks.set(p.id, (k = { id: p.id, name: p.name, path: p.path, sole: p.sole, frames: [] }))
    p.sole = k.sole; const f = { t: run.t, x: p.at.x, z: p.at.z, d: Math.hypot(p.at.x - eye.x, p.at.z - eye.z), seen: sees(p.at.clone().setY(p.at.y + 1)) }
    f.low = lowest(p); k.sole = p.sole
    const prev = k.frames.at(-1)
    f.ground = prev?.ground != null && Math.hypot(f.x - k.gx, f.z - k.gz) < 0.3 ? prev.ground : ((k.gx = f.x), (k.gz = f.z), groundAt(f.x, Math.max(f.low, -0.5), f.z, run.all))
    f.feet = ['l', 'r'].map((s) => at(p.toe[s] ?? p.foot[s]).toArray())
    f.knee = ['l', 'r'].map((s) => (p.hip[s] && p.knee[s] ? 180 - deg(at(p.hip[s]).sub(at(p.knee[s])).angleTo(at(p.foot[s]).sub(at(p.knee[s])))) : null))
    if (p.look) {
      const dir = p.look.clone().applyQuaternion(p.head.getWorldQuaternion(new THREE.Quaternion())), h = at(p.head), to = eye.clone().sub(h)
      f.gaze = deg(dir.angleTo(to)); f.up = deg(Math.asin(dir.y)) // up and down count too: a man who talks to your belt does not look at you
    }
    f.talks = mouths.has(p.id)
    if (prev) {
      const step = Math.hypot(f.x - prev.x, f.z - prev.z)
      if (step > 1.0) f.jump = step // another person took this body, or he was set down somewhere else: not a step
      else if (step > 1e-3) { const y = (f.ground ?? f.low) + 1, hit = crossed(new THREE.Vector3(prev.x, y, prev.z), new THREE.Vector3(f.x, y, f.z), run.all); if (hit) f.wall = nameOf(hit.object) }
    }
    k.frames.push(f)
  }
}

export const tracks = () => [...run.tracks.values()].map(({ id, name, path, frames }) => ({ id, name, path, frames }))

/** Everyone in reach and in view, with where he stands: who the film can show. */
export function cast() {
  const { scene, camera } = stage(), eye = at(camera), sees = inView(camera); scene.updateMatrixWorld(true)
  const row = (p, kind, pos) => ({ id: p.id, name: p.name, kind, x: pos.x, y: pos.y, z: pos.z, d: Math.hypot(pos.x - eye.x, pos.z - eye.z), seen: sees(pos.clone().setY(pos.y + 1)) })
  return [...skinned(scene).map((p) => row(p, 'bones', at(p.foot.l).add(at(p.foot.r)).multiplyScalar(0.5).setY(lowest(p)))), ...instanced(scene).map((p) => row(p, 'instance', p.pos))].sort((a, b) => a.d - b.d)
}

let film = null
/** Which way the camera looks at him: from the player's side of him, or square to that. */
function direction(who, side) {
  const eye = at(stage().camera), dir = new THREE.Vector3(who.x - eye.x, 0, who.z - eye.z).normalize()
  return side === 'side' ? dir.set(-dir.z, 0, dir.x) : dir
}
/**
 * One picture of one person, whole body with the ground under him, from the side (the game's own lights and materials, a camera of ours that cuts away
 * whatever stands in front). alone: only the people are drawn, on black, for the motion number. Returns the pixels.
 */
export function shoot(who, { w = 150, h = 240, alone = false, side = 'side', from = null } = {}) {
  const { scene, renderer, camera, draw } = stage()
  film ??= { rt: new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace }), cam: new THREE.OrthographicCamera() }
  const { rt, cam } = film, H = 2.3, W = (H * w) / h
  Object.assign(cam, { left: -W / 2, right: W / 2, top: H / 2, bottom: -H / 2, near: 0.01, far: alone ? 1.4 : 30 }); cam.updateProjectionMatrix()
  const dir = from ?? direction(who, side)
  cam.position.set(who.x, who.y + 1.0, who.z).addScaledVector(dir, -0.7).setY(who.y + 1.2); cam.up.set(0, 1, 0); // from a little above: the ground then covers what has sunk into it
  cam.lookAt(who.x, who.y + 1.0, who.z); cam.updateMatrixWorld(true)
  const off = []
  if (alone) { const keep = new Set([...skinned(scene).flatMap((p) => p.meshes), ...instanced(scene).map((p) => p.mesh)]); scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && !keep.has(o) && o.visible) { off.push([o, o.layers.mask]); o.layers.mask = 0 } }) }
  const old = { rt: renderer.getRenderTarget(), bg: scene.background, fog: scene.fog, auto: renderer.shadowMap.autoUpdate }
  if (alone) { scene.background = null; scene.fog = null }
  renderer.shadowMap.autoUpdate = false
  const buf = new Uint8Array(w * h * 4)
  try { renderer.setRenderTarget(rt); renderer.clear(); draw(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf) } finally {
    renderer.setRenderTarget(old.rt); scene.background = old.bg; scene.fog = old.fog; renderer.shadowMap.autoUpdate = old.auto; for (const [o, mask] of off) o.layers.mask = mask
  }
  return buf
}

const reel = new Map()
/** Films a person for the sheet: call it once per moment. */
export function clip(who, side = 'side') { const w = 150, h = 240; if (!reel.has(who.id)) reel.set(who.id, []); reel.get(who.id).push(shoot(who, { w, h, side })) }
/** A picture of him alone, always from the direction of his first one: a player who turns must not make a statue look alive. */
export function still(who) {
  const all = (globalThis.__people.alone ??= new Map())
  if (!all.has(who.id)) all.set(who.id, { from: direction(who, 'side'), shots: [] })
  const { from, shots } = all.get(who.id); shots.push(shoot(who, { w: 100, h: 160, alone: true, from }))
}
/** How much of him changed between two pictures of him alone (0 to 1 of his outline), placed where he stands each time. */
export function change(id) {
  const all = globalThis.__people.alone?.get(id)?.shots ?? []; let most = null
  for (let k = 1; k < all.length; k++) {
    let body = 0, diff = 0; const a = all[0], b = all[k]
    for (let i = 0; i < a.length; i += 4) { const la = a[i] + a[i + 1] + a[i + 2], lb = b[i] + b[i + 1] + b[i + 2]; if (la > 12 || lb > 12) { body++; if (Math.abs(la - lb) > 45) diff++ } }
    if (body > 150) most = Math.max(most ?? 0, diff / body)
  }
  return most
}
/** The sheet: one row per person, time runs to the right, his number and what is wrong with him above. */
export function sheet(rows) {
  const w = 150, h = 240, bar = 22, cols = Math.max(...rows.map((r) => reel.get(r.id)?.length ?? 0)), c = document.createElement('canvas'); c.width = cols * (w + 2); c.height = rows.length * (h + bar)
  const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height); g.font = '14px sans-serif'
  rows.forEach((r, y) => {
    g.fillStyle = r.bad ? '#ff7a6b' : '#9fe0a0'; g.fillText(r.label, 4, y * (h + bar) + 16)
    ;(reel.get(r.id) ?? []).forEach((b, x) => { const im = new ImageData(w, h); for (let j = 0; j < h; j++) im.data.set(b.subarray((h - 1 - j) * w * 4, (h - j) * w * 4), j * w * 4); for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255; g.putImageData(im, x * (w + 2), y * (h + bar) + bar) })
  })
  return c.toDataURL('image/jpeg', 0.88)
}

// people-check.mjs against a real page in real Chromium: a street with one good person, then the same street with each fault planted. A check that only
// ever saw made-up numbers proves nothing about the drawn picture. Run from a folder where playwright-core and three resolve.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const three = dirname(createRequire(join(process.cwd(), 'package.json')).resolve('three')), script = join(import.meta.dirname, '../../scripts/people-check.mjs')
// one person: a skeleton with the bone names of a real rig and a box for each part; walk, gaze and place come from ?fault=
const page = `<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script><canvas width="640" height="360"></canvas><script type="module">
import * as THREE from 'three'
const fault = new URLSearchParams(location.search).get('fault'), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100)
const renderer = new THREE.WebGLRenderer({ canvas: document.querySelector('canvas') })
scene.add(new THREE.HemisphereLight('#fff', '#888', 3)); cam.position.set(0, 1.6, 5); cam.lookAt(0, 1.2, 0)
const box = (w, h, d, x, y, z, c, name) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: c })); m.position.set(x, y, z); m.name = name; scene.add(m); return m }
box(40, 0.2, 40, 0, fault === 'feet' ? 0.05 : -0.1, 0, '#555', 'pavement')
if (fault === 'wall') box(0.2, 3, 4, 0.5, 1.5, 0, '#a55', 'shop-front')
function body() {
  const B = {}, bone = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent?.add(b); B[name] = b; return b }
  bone('pelvis', null, 0, 0.9, 0); bone('spine', B.pelvis, 0, 0.2, 0); bone('head', B.spine, 0, 0.5, 0)
  for (const [s, x] of [['l', 0.1], ['r', -0.1]]) { bone('thigh_' + s, B.pelvis, x, 0, 0); bone('calf_' + s, B['thigh_' + s], 0, -0.42, 0); bone('foot_' + s, B['calf_' + s], 0, -0.4, 0); bone('ball_' + s, B['foot_' + s], 0, -0.06, 0.14) }
  const bones = Object.values(B), pos = [], idx = [], si = [], sw = []; B.pelvis.updateMatrixWorld(true)
  const part = (name, w, h, d, dy, dz) => { const g = new THREE.BoxGeometry(w, h, d, 2, 2, 2), o = new THREE.Vector3().setFromMatrixPosition(B[name].matrixWorld), n = pos.length / 3; for (let i = 0; i < g.attributes.position.count; i++) { pos.push(g.attributes.position.getX(i) + o.x, g.attributes.position.getY(i) + o.y + dy, g.attributes.position.getZ(i) + o.z + dz); si.push(bones.indexOf(B[name]), 0, 0, 0); sw.push(1, 0, 0, 0) } for (const i of g.index.array) idx.push(i + n) }
  part('spine', 0.4, 0.6, 0.2, 0.15, 0); part('head', 0.2, 0.25, 0.22, 0.1, 0)
  for (const s of ['l', 'r']) { part('thigh_' + s, 0.14, 0.42, 0.14, -0.21, 0); part('calf_' + s, 0.1, 0.4, 0.1, -0.2, 0); part('foot_' + s, 0.1, 0.08, 0.26, -0.04, 0.06) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(idx); g.computeVertexNormals()
  const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: '#c96' })); m.name = 'person'; m.frustumCulled = false; m.add(B.pelvis); m.bind(new THREE.Skeleton(bones)); scene.add(m); return { m, B }
}
// the walker goes along x between -2 and 2; the leg is solved so the planted foot stays put, and the free one swings through with a bent knee
const walker = body(), talker = body(), others = [body(), body(), body()]; talker.m.position.set(1.5, 0, 2.5); others.forEach((o, i) => o.m.position.set(-3 + i * 1.5, 0, -2.5))
const V = 1, STRIDE = 0.8, T = STRIDE / V
function leg(b, s, dz, up) { const a = 0.42, c = 0.4, h = 0.82 - up - 0.03, d = Math.min(Math.hypot(h, dz), a + c - 1e-3), k = Math.acos((a * a + c * c - d * d) / (2 * a * c)), hip = Math.acos((a * a + d * d - c * c) / (2 * a * d)), dir = Math.atan2(dz, h); b['thigh_' + s].rotation.x = -dir - hip; b['calf_' + s].rotation.x = Math.PI - k; b['foot_' + s].rotation.x = dir + hip - Math.PI + k }
let t = 0
function pose() {
  const u = (t * V) % 8, x = u < 4 ? u - 2 : 6 - u; walker.m.position.set(x, 0, 0); walker.m.rotation.y = u < 4 ? Math.PI / 2 : -Math.PI / 2
  for (const [s, ph] of [['l', 0], ['r', 0.5]]) { const p = ((t / T / 2) + ph) % 1; if (fault === 'gait') { walker.B['thigh_' + s].rotation.x = 0.4 * Math.sin(p * 2 * Math.PI); continue } const planted = p < 0.5, k = planted ? p * 2 : (p - 0.5) * 2; leg(walker.B, s, planted ? STRIDE / 2 - k * STRIDE : -STRIDE / 2 + k * STRIDE, planted ? 0 : 0.14 * Math.sin(k * Math.PI)) }
  walker.B.pelvis.position.y = fault === 'gait' ? 0.9 : 0.87
  talker.m.rotation.y = Math.atan2(cam.position.x - 1.5, cam.position.z - 2.5) + (fault === 'gaze' ? Math.PI / 2 : 0)
  for (const [i, o] of [talker, ...others].entries()) { const w = fault === 'frozen' ? 0.01 : 0.4; o.B.spine.rotation.z = w * Math.sin(t * 1.3 + i); o.B.spine.rotation.x = w * Math.sin(t * 0.9 + i); if (i) o.B.head.rotation.y = fault === 'frozen' ? 0 : Math.sin(t + i) }
}
const draw = () => { pose(); renderer.render(scene, cam) }
// ?orbit: the player walks round the street, which must not make a statue look alive
if (new URLSearchParams(location.search).has('orbit')) { const stand = pose; pose = () => { cam.position.set(5 * Math.sin(t * 0.5), 1.6, 5 * Math.cos(t * 0.5)); cam.lookAt(0, 1.2, 0); stand() } }
window.advanceTime = (ms) => { t += ms / 1000; draw() }; window.render_game_to_text = () => JSON.stringify({ mode: 'playing', talker: { x: 1.5, z: 2.5 } }); draw(); window.__gameReady = true
</script>`

async function look(fault, more = '') {
  const out = mkdtempSync(join(tmpdir(), 'people-')), game = join(out, 'game.mjs')
  writeFileSync(game, "export const talkers = (s) => [{ ...s.talker, says: 'Taxi?' }]\n")
  const srv = createServer((q, r) => { const f = join(three, q.url.slice(1).split('?')[0]); if (q.url.startsWith('/three.') && existsSync(f)) { r.writeHead(200, { 'content-type': 'text/javascript' }); r.end(readFileSync(f)) } else { r.writeHead(200, { 'content-type': 'text/html' }); r.end(page) } })
  await new Promise((ok) => srv.listen(0, ok))
  try {
    const { code, text } = await new Promise((ok) => execFile('node', [script, `http://localhost:${srv.address().port}/`, '--query', `fault=${fault}${more}`, '--seconds', '10', '--game', game, '--out', out], (e, so, se) => ok({ code: e?.code ?? 0, text: so + se })))
    assert.notEqual(code, 2, text)
    assert.ok(readFileSync(join(out, 'people.jpg')).length > 5000, 'the sheet is a picture')
    return { code, kinds: [...new Set(JSON.parse(readFileSync(join(out, 'people.json'), 'utf8')).faults.map((f) => f.fault))], text }
  } finally { srv.close(); rmSync(out, { recursive: true, force: true }) }
}
test('a good street has no fault', async () => { const r = await look('none'); assert.deepEqual(r.kinds, [], r.text); assert.equal(r.code, 0) })
for (const fault of ['feet', 'gaze', 'gait', 'wall', 'frozen']) test(`the planted fault is found, and only that one: ${fault}`, async () => { const r = await look(fault); assert.deepEqual(r.kinds, [fault], r.text); assert.equal(r.code, 1) })
test('statues stay statues while the player walks round them', async () => { const r = await look('frozen', '&orbit=1'); assert.deepEqual(r.kinds, ['frozen'], r.text); assert.equal(r.code, 1) })
test('living people stay living while the player walks round them', async () => { const r = await look('none', '&orbit=1'); assert.deepEqual(r.kinds, [], r.text); assert.equal(r.code, 0) })

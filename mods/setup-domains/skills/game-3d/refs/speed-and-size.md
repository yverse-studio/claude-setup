# Slow or too big: which technique, in which order

Source: reel check 2026-12-26 (`audit/2026-12-26-instagram-reel-check-game-speed.md`). The techniques are standard; the fps and MB numbers in the reel are the maker's own and not ours. Name the technique in the task ("batch the street props with BatchedMesh"), never "fix the lag".

**Rules.** Measure first, then after every step; keep a step only if the number moves. Frames before megabytes. The screen caps fps at 60, so gains past it do not show; measure ms per frame instead. A phone is the target: `npm run phone` ([`testing.md`](testing.md)).

## Slow (fps)

First read `renderer.info` (calls, triangles) and the split CPU vs GPU in [`profiling-and-budgets.md`](gamedev-skills/performance-optimization/references/profiling-and-budgets.md). Then go down the table, one row at a time.

| # | Technique | Where it is described | Gap filled here |
|---|---|---|---|
| 1 | Frustum culling (`frustumCulled` is on by default; merged geometry loses it) | [`threejs-performance`](threejs-api/threejs-performance/SKILL.md), [`testing.md`](testing.md) (instance or merge) | no |
| 2 | Occlusion culling | not built into `WebGLRenderer` | yes, below |
| 3 | Draw call batching (`InstancedMesh`, `BatchedMesh`, merge) | [`threejs-performance`](threejs-api/threejs-performance/SKILL.md) | no |
| 4 | Level of detail | [`crowds-and-lod.md`](crowds-and-lod.md), `THREE.LOD` | no |
| 5 | Billboard impostors for far things | named in `crowds-and-lod.md` | yes, below |
| 6 | Baked light, only for a hero room | [`starter/walkable-room.md`](../starter/walkable-room.md) | no |
| 7 | Object pooling (bullets, particles, enemies) | [`performance-optimization`](gamedev-skills/performance-optimization/SKILL.md) | no |

## Too big (MB)

Look first at textures and at scenery that can be generated; those were the two big wins in the reel (about 64 MB and 41 MB of 147). Check with `npm run phone`: first load stays under 20 MB or has a streaming plan.

| # | Technique | Where | Gap filled here |
|---|---|---|---|
| 1 | Trim sheets, one palette texture, shared small noise textures | [`technical-art.md`](threejs-game-skills/threejs-aaa-graphics-builder/references/technical-art.md), [`SKILL.md`](../SKILL.md) | no |
| 2 | Mesh quantization, Draco or Meshopt | [`threejs-asset-pipeline`](threejs-api/threejs-asset-pipeline/SKILL.md) | no |
| 3 | Seeded procedural scenery | | yes, below |
| 4 | Tree shaking (the Vite build does it) | `vite-patterns` | no |
| 5 | Own synthesised audio instead of files | the audio role file | no |

Skip: 1.4 MB as a target. Repeating blocks fit a seed; characters, photos and recorded voices do not.

## Occlusion culling

`WebGLRenderer` has no switch for it (`occlusionTest` lives only in the shared renderer behind `WebGPURenderer`). On WebGL do it by hand:

1. Group scenery by block or room: one `Group` per block, `userData.bounds` as a `Box3`.
2. Each frame (or every 100 ms), decide per block whether the camera can see it: a cheap test such as "block is in the camera's room or in a listed neighbour" (portals), or a ray from the camera to the block centre against low-poly wall boxes.
3. Set `group.visible = false` for the hidden blocks. Keep a block visible if any test is unsure.
4. Measure `renderer.info.render.calls` before and after, and check by walking with `npm run play` that nothing pops in at a corner.

## Billboard impostors

For trees, far buildings and far stalls, replace the full mesh beyond a distance with one textured quad.

1. Render the object once from the side into a `WebGLRenderTarget` (transparent background, orthographic camera), or bake it in Blender; keep 128 to 256 px.
2. Build a `PlaneGeometry` with that texture (`transparent`, `alphaTest` 0.5, `depthWrite` on). One shared material.
3. Make it face the camera about the vertical axis only (`quad.rotation.y = Math.atan2(dx, dz)`), and use `InstancedMesh` for many.
4. Switch with `THREE.LOD` (the quad is the last level) or by distance, with a margin so it does not flicker.
5. Check from the far camera that the swap does not show; far humans stay silhouette cards ([`crowds-and-lod.md`](crowds-and-lod.md)).

## Seeded procedural scenery

Repeating scenery (buildings, props, trees, road pieces) is stored as a few small parts plus a seed, not as one file per object.

1. Use a seeded RNG (for example mulberry32), never `Math.random()`: same seed, same city, so tests and screenshots repeat.
2. Make a small kit of parts (5 to 20 meshes). Place them from the seed on a grid or along the road; the same seed and chunk index give the same chunk.
3. Build per chunk and render with `InstancedMesh` or `BatchedMesh`, so batching and frustum culling keep working. Spread generation over frames; do not build everything in one.
4. Hand-author what carries the story; generate the filler. Pin the seed in the test URL (`?seed=1`).
5. Measure MB and first load before and after.

```js
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

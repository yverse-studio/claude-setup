# Slow or too big: which technique, in which order

Source: reel check 2026-12-26 (`audit/2026-12-26-instagram-reel-check-game-speed.md`). The techniques are standard; the fps and MB numbers in the reel are the maker's own and not ours. Name the technique in the task ("batch the street props with BatchedMesh"), never "fix the lag".

**Rules.** Measure first, then after every step; keep a step only if the number moves. Frames before megabytes. The screen caps fps at its refresh rate (often 60), and the frame interval is capped the same way, so gains past it do not show there; measure CPU ms in `render()` and GPU time instead ([`Measure First`](threejs-api/threejs-performance/SKILL.md)). A phone is the target: `npm run phone` ([`testing.md`](testing.md)).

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
2. Each frame (or every 100 ms), decide per block whether the camera can see it. Cheap test: the block is in the camera's room or in a listed neighbour (portals). Ray test: cast rays from the camera to the centre and the 8 corners of `userData.bounds` against low-poly wall boxes, leaving out the block's own walls, with `raycaster.far` set to the distance to the point and wall boxes about 1 m smaller per side for buildings (for rooms use the portal test). Hide only if every ray is blocked (one centre ray hid blocks in plain view in a test city).
3. Set `group.visible = false` for the hidden blocks. Keep a block visible if any test is unsure. Keep lights and visible shadow casters outside the group (a hidden group loses its shadow, and a hidden lamp changes the light count and recompiles shaders).
4. Measure `renderer.info.render.calls` before and after. For pop-in, render the same camera at several spots of a walk with hiding on and with every group visible; the two pictures must match. `npm run play` only proves the round still works (it keeps three screenshots, it cannot see pop-in).

## Billboard impostors

For trees, far buildings and far stalls, replace the full mesh beyond a distance with one textured quad.

1. Render the object once from the side into a `WebGLRenderTarget` (`renderer.setClearAlpha(0)` (restore the old alpha and call `setRenderTarget(null)` afterwards), orthographic camera), or bake it in Blender; keep 128 to 256 px.
2. Build a `PlaneGeometry` with that texture on one shared `MeshBasicMaterial` with `alphaTest: 0.5` (no `transparent`: a cutout stays opaque and draws correctly in any order, see [`threejs-materials`](threejs-api/threejs-materials/SKILL.md)). Lit materials light the baked picture twice.
3. Face the camera about the vertical axis only: yaw = `Math.atan2(dx, dz)` with `dx`, `dz` = camera minus quad in world space, no rotated parent. For many quads write each instance's own yaw and position with `setMatrixAt` , set `instanceMatrix.needsUpdate = true` and call `computeBoundingSphere()` after every refill ([`threejs-performance`](threejs-api/threejs-performance/SKILL.md)), or the mesh is culled at its old place; `rotation.y` on an `InstancedMesh` turns the whole set about its origin.
4. Switch full model and quad by distance with a margin so it does not flicker. `THREE.LOD` is for single objects only (over instances it switches all at once). For many, sort instances by distance into one mesh of full models and one of quads (set `mesh.count` on both, then refresh both as in step 3), or use `@three.ez/instanced-mesh` ([`crowds-and-lod.md`](crowds-and-lod.md)).
5. Check from the far camera that the swap does not show; far humans stay silhouette cards.

## Seeded procedural scenery

Repeating scenery (buildings, props, trees, road pieces) is stored as a few small parts plus a seed, not as one file per object.

1. Use a seeded RNG (for example mulberry32), never `Math.random()`: same seed, same city, so tests and screenshots repeat. The generator already exists: `next(seed)` in the new-game template (`mods/setup-skills/skills/publish/templates/new-game/src/rules.ts`) and `createSeededRandom` in [`random.ts`](threejs-game-skills/threejs-gameplay-systems/assets/threejs-vite-game/src/utils/random.ts); copy, do not rewrite.
2. Make a small kit of parts (5 to 20 meshes). Place them from the seed on a grid or along the road; the same seed and chunk index give the same chunk (one generator per chunk, seeded from seed and chunk index).
3. Build per chunk and render with `InstancedMesh` or `BatchedMesh`, so batching and frustum culling keep working. Spread generation over frames; do not build everything in one.
4. Hand-author what carries the story; generate the filler. Pin the seed in the test URL (`?seed=1`).
5. Measure MB and first load before and after.

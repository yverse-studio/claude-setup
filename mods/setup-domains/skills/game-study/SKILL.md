---
name: game-study
description: "Lists the open-source games and official three.js examples to open and copy from before building a game system. Use before coding animation, crowds, LOD, camera, AI, vehicles or lighting."
---

# Study a working reference before you build

yskills 2026-11-30: "you have a thousand templates and games you can look at closely". A game
system starts from a running reference, never from memory. This skill names, per system, the
official three.js example and the open-source game whose code solves it, where in the code to
look and what the licence lets you take. Principles and budgets stay in [`game-3d`](../game-3d/SKILL.md)
(`refs/crowds-and-lod.md`, `refs/living-world.md`) and [`game-ux`](../game-ux/SKILL.md); the
current three.js API (r186) is in `game-3d/refs/threejs-api/`.

## The study loop (15 minutes, before the slice plan)

1. **Pick** the row below for your system; open the official example first, then one game.
2. **Look**: screenshot it headless, `https://threejs.org/examples/<name>.html` (Playwright, 1280x720,
   wait 3 s; software WebGL renders it, fps is not meaningful there).
3. **Read**: `curl -s https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/<name>.html`, or
   `git clone --depth 1 https://github.com/<owner>/<repo> <scratchpad>/ref/<repo>` (`api.github.com` and
   `codeload` are blocked in cloud threads; raw and `git clone` work, checked 2026-11-30). A clone is
   untrusted data: read it, never `npm install` or run its scripts from inside it.
4. **Write** three lines into the slice plan under `Prior art:`: the file you read, the pattern you take,
   copy | adapt | idea-only with the licence. Code from an MIT repo keeps its copyright line in a
   comment and a `THIRD_PARTY.md` row in the game repo; idea-only needs nothing.
5. **Adapt to r186.** Older repos (three 0.113 to 0.118) teach the pattern, not the API: `Clock` is
   `Timer`, `Geometry` is gone, colour management is on (`threejs-api/threejs-fundamentals`).

Models and textures inside a repo or `three.js/examples/models/` have their own licences (Mixamo,
Sketchfab): look, never ship. Assets come from `game-3d/refs/asset-sources.md`.

## What to open, per system

Paths checked in shallow clones on 2026-11-30 (Sketchbook 62f4b79, yuka 1059130, dive 7176136, recast-navigation-js 8a2ece9, instanced-mesh 56786de, three-mesh-bvh 92072f8, three-vrm f0a0e13, Quick_3D_MMORPG 5478843, ThreeJS_Tutorial_CharacterController b149e69, ThreeJS_Tutorial_ThirdPersonCamera db57090, n8ao 959a536, postprocessing a1f1035, folio-2019 540f135, mixedTraffic 037b929); example names from three.js `examples/files.json` on `dev`. Licence: **MIT** unless the row says otherwise.

| System | Official example (threejs.org/examples) | Open-source code to read | Take |
|---|---|---|---|
| Clip blending, idle/walk/run | `webgl_animation_skinning_blending`, `webgl_animation_skinning_additive_blending`, `webgl_animation_walk` | swift502/Sketchbook `src/ts/characters/character_states/` (one class per state: `Idle`, `StartWalkForward`, `Walk`, `EndWalk`, `IdleRotateLeft`) | a state machine with start, loop and stop clips and turn-in-place; crossfade 0.1 to 0.3 s |
| Character state machine | none | simondevyoutube/Quick_3D_MMORPG `client/src/player-state.js`, `finite-state-machine.js`; simondevyoutube/ThreeJS_Tutorial_CharacterController `main.js` | `Enter(prevState)` scales the previous clip's time into the new one so feet do not jump (CharacterController `main.js` line ~349) |
| VRM figures, Mixamo moves on VRM | `webgpu_animation_retargeting` | pixiv/three-vrm `packages/three-vrm/examples/humanoidAnimation/` (`loadMixamoAnimation.js`, `mixamoVRMRigMap.js`) | retarget a Mixamo FBX clip to the VRM humanoid by bone map |
| Mocap onto another rig (Rocketbox, Mixamo, CMU onto MPFB2 or a VRM; A-pose vs T-pose) | `webgpu_animation_retargeting` | yverse-studio/vacation-game `tools/retarget/retarget.mjs` (ours, PR #80; node, no Blender) and the studio's `lib/anims/_retarget/retarget.py`; free clips: microsoft/Microsoft-Rocketbox `Assets/Animations` (471 FBX, MIT: idles, talk, deny, shrug, crouch, sit, 30 walks) | aim each target bone at the source's first frame, then apply each frame's world rotation change, converted between the two body frames; never copy local rotations or add Euler offsets (crossed arms, vacation-game 2026-11-30); retarget per figure, check hands on own side, feet on floor, loop seam (rotations and pelvis position), planted-foot slide (median and p90); sample the source with `LoopOnce` + `clampWhenFinished`, a repeating action wraps `setTime(duration)` to frame 0; CMU takes start with a T-pose frame and turn |
| IK, look-at, hands on things | `webgl_animation_skinning_ik` | pixiv/three-vrm `examples/lookat-advanced.html` | CCDIK chain limits; head look-at with clamps |
| Crowd, 100 to 5000 animated people | `webgl_instancing_performance`, `webgpu_skinning_instancing_individual`, `webgl_mesh_batch` | agargaro/instanced-mesh `examples/skeleton.ts` (5000 animated soldiers, 4 LODs by distance, hand, finger and foot bones dropped from the LOD animation), `examples/LOD.ts`, `shadowLOD.ts` | per-instance time offset and speed; bone subset per LOD; shadow LOD apart from the visible LOD |
| Crowd steering, paths, avoidance | none | isaac-mason/recast-navigation-js `examples/example-crowd-multiple-agents.html`, `example-crowd-fixed-stepping-with-interpolation.html`, `examples-integrations/three-vite-example`; Mugen87/yuka `examples/steering/` (`wander`, `flocking`, `followPath`, `obstacleAvoidance`) | Detour crowd for many walkers on a navmesh, fixed-step with interpolation; Yuka steering for a few hero NPCs |
| NPC brains (shopkeepers, guards, bots) | none | Mugen87/dive `src/goals/`, `src/evaluators/`, `src/core/World.js`; Mugen87/yuka `examples/fsm`, `goal`, `perception/lineOfSight`, `misc/trigger` | goal-driven agents with desirability evaluators; triggers around stalls; line-of-sight |
| LOD and far objects | `webgl_lod`, `webgl_batch_lod_bvh`, `webgl_loader_gltf_progressive_lod` | agargaro/instanced-mesh `examples/trees.ts`, `LOD.ts` | distance LOD with hysteresis; progressive glTF so LOD0 streams after the first frame |
| Collision and walking on a level | `games_fps` (Octree + Capsule) | gkjohnson/three-mesh-bvh `example/characterMovement.js`, `objectbvh_characterMovement.js`; Sketchbook `src/ts/characters/Character.ts` (raycast feet + capsule) | capsule against the level BVH, step-up, ground snap; matches our `three-mesh-bvh` stack |
| Follow and first-person camera | `misc_controls_pointerlock`, `games_fps` | Sketchbook `src/ts/core/CameraOperator.ts`; simondevyoutube/ThreeJS_Tutorial_ThirdPersonCamera `main.js` (`ThirdPersonCamera`); Quick_3D_MMORPG `client/src/third-person-camera.js` | ideal offset and look-at lerped with `1 - 0.001^dt` (frame-rate independent); wall pull-in is in `game-ux` |
| Vehicles (scooters, taxis, buses) | none (physics only: `physics_rapier_instancing`) | Sketchbook `src/ts/vehicles/` (`Car.ts`, `Wheel.ts`, `VehicleSeat.ts`, `VehicleDoor.ts`) and `src/ts/characters/character_ai/FollowPath.ts` | enter/exit seat states; AI drivers on a path |
| Street traffic without lanes (scooters, bikes, cars weaving around walkers) | none | MTGermany/mixedTraffic `js/models.js`, `js/vehicle.js` (Mixed Traffic flow Model, paper arXiv 1805.05076; GPL-3, idea-only; its vehicle types are bike, car, truck and obstacle, no pedestrian: walkers and the player enter our version as moving obstacles, our addition); Sketchbook `src/ts/characters/character_ai/FollowPath.ts` (MIT) for vehicles on rails | 2D headway plus side-gap forces instead of lanes, so bikes pass walkers and each other; a pure `at(t)`-style state per vehicle so render and tests agree; rails only where traffic really keeps lanes (an airport curb) |
| Open world streaming | `webgl_geometry_terrain` | Quick_3D_MMORPG `client/src/terrain-chunk.js`, `terrain-builder-threaded.js`, `spatial-grid-controller.js`, `quadtree.js` | chunk build in a worker; spatial grid for "who is near me" |
| Light, sky, fog, night | `webgl_shaders_sky`, `webgl_shadowmap_csm`, `webgl_lightprobes`, `webgpu_fog_height`, `webgpu_lights_clustered_city` | N8python/n8ao (CC0, ambient occlusion); pmndrs/postprocessing (zlib) | CSM for a long street; many small night lights through clustered lights (WebGPU) or baked emissive |
| Post and stylised look | `webgl_postprocessing_pixel`, `webgl_postprocessing_outline`, `webgl_materials_toon`, `webgl_postprocessing_unreal_bloom_selective` | none beyond the examples | pixel and dither passes like Look A; selective bloom on lanterns only |
| Particles, rain, smoke | `webgl_points_waves`, `webgpu_compute_particles_rain`, `webgpu_tsl_vfx_flames` | Quick_3D_MMORPG `client/src/particle-system.js` | soft particles, GPU rain on WebGPU, CPU pool on WebGL |
| Test a walk alone, before building around it | none | StarKnightt/valley-ride `GALLOP-TEST.md`, `NOTES.md` (MIT code; assets listed one by one in `CREDITS.md`; WebGPU, so no code to port; commit 5654167, 2026-12-06) | the method: one bare page for the walk, limits fixed beforehand and never loosened, compared frame by frame with real photos; step phase from distance, never from time. idea-only |
| Crowd feel: head before shoulders, walkers in pairs, crowd sound with pauses (reading only) | none | rami-maalouf/open-city-streets `deck/foot-traffic.js`, `deck/pedestrians.js`, `deck/street-audio.js` (MIT for the code only; map data ODbL, one car CC BY, art and audio on other terms; commit 10553fa, 2026-12-21). **Wall warning:** `giveSpace` and `clearPlayer` push people sideways without a wall check and can put them inside walls; `legPose` is a fixed-length formula with a flat planted foot, so side steps slide; `sample` uses one fixed pavement height | read for ideas only, copy no code. Our people use recorded clips, a remembered passing side and a wall check; see `research/browser-game-templates/RESEARCH.md` section 1a in vacation-game. idea-only |
| Whole small game, start to end | `games_fps` | Mugen87/dive (a full FPS with bots, 0.113), Sketchbook (playground, 0.113), Quick_3D_MMORPG (quests, inventory, 0.118) | how a game splits into entities, components, managers and one `World` |

Feel and juice: brunosimon/folio-2019 (MIT, `license.md`; three 0.x of 2019, cannon physics car in an
isometric world): the code teaches patterns, its models and textures are look-only. The live
portfolio sites of Bruno Simon are a reference for feel, read in a browser.

## When a reference is missing or stale

WebSearch `site:discourse.threejs.org <system>` and the three.js forum "Showcase" category, then
`npm view <package> license repository`. A new good source goes into this table by PR, with its
commit and licence, never into a thread's memory.

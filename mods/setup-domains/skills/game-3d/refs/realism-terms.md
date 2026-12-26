# Realism terms: what each one changes, the cheap version, when to skip

Use it in a brief: "warm core in the lanterns" instead of "more realistic". `threejs-api` says how to call these things;
this page says which to pick. Source: the Instagram reel https://www.instagram.com/reel/DhRIGUrO5hi/ (12 shader terms) checked against a night-market scene,
vacation-game 2026-12-23. **Frame costs are estimates [I]: nothing was measured on a graphics card.** Measure on the
target laptop by switching each one off before you trust a number. Order for a new scene: materials, light, fog, bloom,
tone mapping, one at a time, look after each; for a scene whose fog and bloom are already tuned, start at the top gaps.

| Term | What it changes | Cheap version | Est. cost [I] | Skip when |
|---|---|---|---|---|
| Procedural noise (`diffuse *= fbm(worldPos)`) | tiling stops showing; grime and wear | noise painted once into a small texture; value noise only in masks | near 0 | the texture is a photo that does not repeat |
| Normal map | grain and relief on ground and walls | one small tiling normal map on the ground only | 0.1 to 0.5 ms (the ground fills the picture) | the look is flat-shaded or low-poly on purpose |
| Roughness map | wet against dry, matte against gleam | split by the puddle mask, plus a weak lamp gleam on the ground | 0.1 to 0.5 ms | everything is meant to be matte |
| Ambient occlusion (`GTAOPass`) | dark corners, things sit in the world | **soft dark discs under things in one draw call** (people, stools, scooters, crates) | about 0.1 ms | never skip the discs; skip the pass: it draws the scene again for normals, too costly in a crowded scene |
| Soft directional shadows | light direction, depth | none; use the discs above | high (one extra scene draw per shadow light) | many point lights (eight lamps would need one map each) |
| Subsurface scattering (`emissive = wrap(light)`) | lanterns, paper, thin cloth read as lit from inside | bright warm middle, darker rim in the object's own shader; keep average brightness | under 0.1 ms | nothing translucent in view |
| Planar reflection | wet street mirrors lamps and signs | mirror only the light sources (`living-world.md` rule 8); a `Reflector` draws the scene again | a second scene draw | one puddle or none; use lamp streaks |
| Caustics | light ripples under clear water | none | n/a | street puddles and shallow water: they need clear water over stones |
| Fresnel rim (`pow(1 - dot(N, V), 4)`) | dark figures stop melting into a dark street | thin warm edge on figures only | under 0.1 ms | the background is bright |
| Fog | depth, haze, hides pop-in | distance fog with a warm tint far away | near 0 | an interior with no far view |
| Emissive bloom | lamps and signs glow | own half and quarter size blur, not `UnrealBloomPass` | small | day scenes with no strong lights |
| Tone mapping (ACES) | bright values stop clipping to flat patches | soften only the top end in the last pass; full ACES shifts every tuned colour | near 0 | the look is tuned colour by colour: do lanterns first, as they change the bright end |

Skip list for a web game: GTAO pass, real shadow maps in a dense scene, caustics, `UnrealBloomPass`, real volumetric fog.
The reel's "volumetric fog" is plain distance fog, the same kind as ours.

Open: the numbers above are estimates; add measured ones with the laptop and date when a thread has them.

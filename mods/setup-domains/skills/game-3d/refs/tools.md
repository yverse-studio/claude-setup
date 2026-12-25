## 5b. Tools: what is installed and why (checked 2026-10-07)

Plugin directory, skills.sh and the ECC index were searched (`toolbox` `find.mjs`,
`SearchPlugins`, `SearchSkills`). Nothing in the Anthropic Directory fits a cloud three.js
team: the Unity plugin is for Unity, CellCog and Mojulo are generation services. One candidate
to read on the PC later: `parallax-threejs` (community: three.js and GLSL debugging, visual
regression tests; needs its own MCP servers). The two best community skill packs were read in
full and vendored as text into `refs/` (licences in `THIRD_PARTY.md`); a game thread reads the
ones its slice needs:

| Folder under `refs/` | Use it for |
|---|---|
| `threejs-api/threejs-<topic>` (fundamentals, geometry, materials, lighting, textures, animation, loaders, shaders, postprocessing, interaction, performance, asset-pipeline) | current three.js API, verified against `three@0.186.1` (cloudai-x/threejs-skills, 2026-11-30; replaces the three gamedev-skills `threejs-*` copies). Each ends in Common Mistakes: the outdated calls models still write |
| [`game-study`](../../game-study/SKILL.md) (ours) | which official example and open-source game to open and copy from per system (animation, crowds, LOD, camera, NPC AI, vehicles, light) |
| `gamedev-skills/camera-systems`, `game-feel`, `level-design`, `audio-design` | the follow camera, juice, pacing, adaptive music |
| `gamedev-craft/character-animation` (MIT, 2026-12-23) | gait phase from distance over stride, planted feet, transitions matched by the supporting foot, foot-slide and bone-turn tests; read before any walk, idle or figure motion work |
| `gamedev-skills/game-ai` (+ `references/pathfinding.md`, `fsm-perception-steering.md`) | NPC layers (perceive, decide, path, steer, animate), minimum time in a state, reaction delay, queued state changes, headless stuck check. It leans to enemies and combat: for walkers and talkers use the layers, the state-time and delay numbers and the stuck check |
| `gamedev-skills/performance-optimization` | frame and asset budgets (engine-neutral) |
| `gamedev-skills/steam-publish` | SteamPipe, depots, branches, store page (engine exports there are Godot/Unity; our Electron path is §5) |
| `threejs-game-skills/threejs-gameplay-systems` | Vite + TypeScript scaffold (`assets/threejs-vite-game`), physics choice, genre notes |
| [`game-ux`](../../game-ux/SKILL.md) (ours), [`controls-baseline`](../../game-ux/refs/controls-baseline.md) | controls floor, mouse look, HUD, onboarding, idle NPCs |
| `refs/low-poly.md`, `refs/asset-sources.md` (ours) | sourced low-poly budgets, shading, rigging and glTF rules; the pick-the-best-source table with licence checks (2026-10-25) |
| `refs/animation-library.md` (ours) | where the laptop animation library is, its 7 packs and licences, search tags, gaps (2026-12-23) |
| `refs/realism-terms.md` (ours) | shader terms: what each changes, cheap version, when to skip (2026-12-23, costs estimated) |
| `threejs-game-skills/threejs-aaa-graphics-builder` | `references/visual-scorecard.md`: the 10-point look check the design critic uses with the references |
| `threejs-game-skills/threejs-qa-release` | Playwright canvas inspector, bot playtest, release checks |

Libraries are per game via npm (§1); nothing global to install. Blender's official connector
(PC only) and VRoid Studio stay yskills' PC tools (`toolbox` catalog `data-web.md`). When a
better tool appears, fix this table and the catalog, not a thread's memory.

Verdicts that cost a search each:

- Autodesk Fusion: free personal use is non-commercial with revenue under 1000 USD a year, and it is CAD, not a game-base tool: skip (3d-route, 2026-10-18).
- Do not install OpusGameLabs/game-creator: no licence file (all rights reserved by default), its money step is a crypto wallet and it deploys to GitHub Pages; copy only the ideas (QA after every step, play hooks) (game-route, 2026-10-17).
- Selling 3D models comes last, from assets our games already made: Fab pays 88 % but needs clean topology, which AI meshes rarely have [inferred]; CGTrader payout is 55 % rising to 80 % by yearly sales since 2026-09-15 and sellers report falling sales (game-route, 2026-10-17).

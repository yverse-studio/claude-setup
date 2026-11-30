# Plan: gaming and three.js skills with concrete references (2026-11-30)

Brief: Programmer · setup · M, thread "Add gaming and Three.js skills". yskills: "recherchiere und hol dir gaming
skills und three js skills", "du hast doch tausend vorlagen und spiele die du genau anschauen kannst".

## Gap audit

- `game-3d` holds engine choice, pipeline, budgets and lessons; its `refs/` vendor two packs (gamedev-skills,
  threejs-game-skills) with three short three.js API files (scene setup, glTF loading, materials and lighting).
- `game-ux` holds controls, camera feel, HUD, idle NPCs. `refs/crowds-and-lod.md` and `refs/living-world.md` hold
  crowd and world principles with budgets.
- Missing: (1) API coverage for animation, instancing and BatchedMesh, textures, shaders, post, interaction and
  performance at r186; (2) any list of working code to open per system: everything is principle, nothing says
  "open this file of this game".

## Method

1. Searched skills.sh, the plugin hubs and GitHub (2026-11-30). Best API pack: cloudai-x/threejs-skills (MIT,
   ~3.8k stars, verified against `three@0.186.1`, our pinned version). Read in full: plain markdown, no scripts.
2. Vendor its 12 non-React skills into `game-3d/refs/threejs-api/`; drop the three smaller gamedev-skills
   `threejs-*` copies they supersede (no other file links them).
3. New skill `game-study`: a study loop (look headless, read via raw or `git clone --depth 1`, write `Prior art:`)
   and one table per system: official example names from `examples/files.json`, open-source repos with the file
   paths checked in shallow clones and their licences.
4. List it for Kit `game` (`docs/TEAMS.md`), the Programmer playbook, `game-3d` and `MAP.md`; symlink into
   `mods/setup-domains`.

## Risks

- Old repos (three 0.113 to 0.118): the skill says they teach patterns, not API.
- Licence files under other names (`license.md` in Bruno Simon's folio-2019, MIT): read case-insensitively; bundled models and textures stay look-only.
- Example models carry their own licences: marked look, never ship.

## Acceptance

- `node scripts/check.mjs` and `node scripts/pre-pr.mjs` green.
- Every path and example name in `game-study` exists at the named commit (spot list in the PR's `Tested:`).
- The description fires on "300 walking shoppers", "follow camera like Sketchbook", "which example for LOD" and
  stays silent on billing, SEO and Blender garment questions.
- Kit `game` row, Programmer `Uses:` and `game-3d` table name `game-study`.
- Gate: a fresh Reviewer thread.

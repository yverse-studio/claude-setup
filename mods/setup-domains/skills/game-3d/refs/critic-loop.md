# Critic loop: compare movement with a real clip before the gate

Source: `research/game-dev-with-claude` section 5, brief 3 (vacation-game, 2026-12-23); measured checks first, because vision models are weak on motion faults (`research/game-test-skills`). It makes the "Motion Evidence" step (`refs/threejs-game-skills/threejs-qa-release/references/visual-test-harness.md`) required for the slices below.

## When it applies

A **visible slice that moves**: a figure, a walk, an idle, a turn, a crowd, a vehicle, a camera move or a hands animation, in a game PR. It runs in the builder's thread, before the PR asks for the gate. A slice with no motion (text, menu, a still prop) skips it. Say in the PR body which of the two it was.

## The loop

1. **Fix one spot.** One place, one camera, one seed, one clip length (`?seed=1&paused=1`, a spot from `test/game.mjs`). The spot is written into the ledger in round 1 and is replayed in every later round, never swapped.
2. **Measured checks first.** `npm run people` (and `npm run phone` for frame rate) on that spot. A measured fault is fixed before any critic is called: a critic is asked only about what the numbers cannot say. A check that fails or cannot look ends the round there.
3. **Record, then put the clip beside a real reference.** `node scripts/critic-loop.mjs round --spot <name> --query "..." --ref <real clip or picture strip>` films the spot (the people check's sheet), cuts the reference to the same number of pictures and writes `critic-brief.md`. The reference is a real clip of the same kind of motion. In the cloud it is a public clip that shows no private person (licence in `assets/manifest.json`; not committed unless it is free to publish). A loop against yskills' own trip clips runs only on the laptop and its pictures stay out of git.
4. **A fresh critic.** A new subagent or thread each round: never the builder, never one that saw an earlier round. It gets `critic-brief.md` and the pictures and nothing else. The control comes first: the critic looks at the reference against itself and must find nothing worse than a shrug; a critic that finds a fault there is not trusted that round.
5. **One fix.** The critic names the single worst gap (what, where in the clip, how it differs from the reference, a number if one exists). The builder records it (`critic-loop.mjs note --worst "..." --fixed "..."`), fixes that one thing as a tiny job, and nothing else.
6. **Replay.** The same spot again, plus one new spot (another place, or the same place from the other side). Back to 2.

## Stop

- **Done:** the critic finds nothing worse than the reference allows, on the fixed spot and on the new one, and the measured checks are green (`note --done`).
- **Cap: 8 rounds** (a proposed limit; the public example cost over a million tokens). `critic-loop.mjs` refuses round 9. The builder then writes the worst open gap into the PR body and goes to the gate with it, not with a claim that it is fine.

## What it is not

These passes are the builder's own and are **not gate rounds**. They carry no `Gate <score>/5` headline, are not in the gate's ledger, and the gate's own limit (`operator/gate.md`, The hard round counter) stays as it is: the gate still starts at round 1, with a fresh reviewer who never sees the critic's words. A loop that ended "done" is evidence in the PR, not a pass.

## Boundaries

claude-setup is public: no raw clips, nothing private about a trip, no UFSC clip, in this rule, the script or its tests.

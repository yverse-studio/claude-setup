# The 5/5 gate

A gate runs this on one PR: size S and M in the author thread, size L in a fresh gate thread (see Gate size); in a plain chat the operator, always with fresh subagents.
Five pass/fail checks, never a star score: judges grade their own team's work too kindly, so each
check is a hard yes or no from someone who didn't write the code.

| # | Check | Who | Gets only | Applies |
|---|---|---|---|---|
| 1 | CI (its `floor-guard` step fails a skipped or deleted test, fewer assertions, a new suppression; a `floor-ok:` commit waives it, so judge the reason) and `Workers Builds: <worker>` green on the head SHA; in a private repo (Actions off, `publish` skill) the same checks run locally on the head SHA and the gate reads their output | check runs, or the local run's output | | always |
| 2 | Every acceptance criterion passes on the preview; for an app with changeable items also the Designer's `design/INTERACTIONS.md` walked end to end as journeys (not single routes) on the real build at 320, 390 and 1440 px (320 is walked, not screenshotted), reload, back and undo included (unit checks alone do not pass) | `evaluator` | the head SHA's preview URL (from the Workers Builds check or Cloudflare's PR comment), the slice's criteria | always |
| 3 | Nothing blocking | a **fresh** Reviewer subagent, the `code-reviewer` agent file (a ship-check review counts when its agent was asked for the gate verdict and posted it on this head) | the diff, the slice goal in 2 sentences; it also reads the PR body's `Lessons:` line and fails the check when the named home does not hold the lesson or the "none, because" reason is not true (CI only checks the shape) | always |
| 4 | Nothing blocking, no CRITICAL/HIGH | `security-reviewer` on the diff; `red-team` on the preview | the diff; the preview URL and routes; `docs/SECURITY.md` | auth, payments, user input or secrets touched; red team always on the last PR before launch |
| 5 | Nothing blocking | `design-critic`, run by a fresh subagent, never by the PR's author (the Programmer roster lacks it on purpose; an author's pre-check, `ui-review`, is not check 5); `legal-reviewer` when pages, forms, tracking, embeds or AI output change | phone and desktop screenshots, the preview URL | UI changed (fails when `ui-review/scripts/design-check.mjs` fails: no Direction citing three captures in `design/reference/`, no palette with passing text pairs, no type scale or no `## Bar` ([`roles/designer.md`](roles/designer.md), Art direction first); when `design-critic` names any `ui-review/SLOP.md` pattern; or the PR body has no design-vote line; the evaluator checks each `## Bar` item on the preview); `legal-reviewer` always on the last PR before launch |

A check that doesn't apply passes; say "n/a" in the table. A reviewer verdict in checks 3 to 5 without quoted lines, the test-gap answer and a `Not judged:` list is not a pass ([`roles/reviewer.md`](roles/reviewer.md), Report).

## Prior art at the gate

yskills 2026-11-30: planners and builders rebuilt instead of reusing proven recipes. Every plan and hand-in names its prior-art list: a plan its `## Prior art` section ([`roles/planner.md`](roles/planner.md), Prior art first), a code PR its body's `Prior art:` line, an asset hand-in its pre-gate file's Recipe row (below). One without it goes back unscored and the round does not count. A FAIL: a result that skips a recipe with an earlier gate PASS for the same kind of job and lists it nowhere as `not reused: <why>`, and a replaced recipe whose old step is missing from `## Carried over`. [advisory]

## Lock before an expensive step

Before any costly simulation, bake or final render, the pose or shape is locked: the cheap state sits beside its reference on one sheet and a gate passes it. The lock is a `LOCK.md` beside the sheet: `Lock: PASS`, `Reference: <path>`, `Sheet: <side-by-side sheet>`, `Gate: <verdict link or path>`, `Inputs: <plan>` or `Inputs: none, <why>` (`node scripts/prior-art.mjs lock <file>`). The Reviewer who passed the sheet writes the file, one per job and plan. The runner refuses an expensive job without a green plan, pre-gate file, lock (`docs/pc-claude-user.md`); a final render or bake that ran under `--cheap` is a FAIL at its gate. [guard: scripts/laptop-job.mjs, test scripts/prior-art.test.mjs]

## Before a builder asks for a gate (the pre-gate file)

A builder of an asset or a scene (Animator, Character TD) writes one pre-gate file per asset, `PREGATE.md` next to its gate pictures in the project files, and hands in with a line `Pre-gate: plan <path>` or `Pre-gate: gate <path>` (GameDev 2026-11-15, yskills: "diese Fehler hatten wir doch alle schon"). `node scripts/pipeline-gates.mjs pregate <file> --stage plan|gate --root <project files folder>` prints OK or the problems; the hook runs the same check on every hand-in: a `Done:` post, a `Gate request:` line, a message with a picture or a video. A plan goes to its gate with a `Gate request:` line and stage plan; a `Done:` post and every picture need stage gate. [guard: hook global/rule-guard.mjs]

1. **Recipe.** The passed recipe the job copies, as a line copied word for word from the project's proven list, with the asset that passed and its score. When none passed the row says `none, searched <docs>` and the plan gate judges the new route.
2. **Pitfalls.** Five rows or more, each a line copied from the project's Don't, pitfall and lessons lists or from the gate files of the passed comparable asset, each with the number or the picture that checks it; a project with fewer written pitfalls fills up with `none, searched <docs>` rows. Each quote is used once. Each doc that the project's `PREGATE-DOCS.md` lists for this type is quoted at least once; a laptop doc is quoted from its copy in the project files.
3. **Before the build gate.** Each row is ticked, the self-score is 4.8 or more with its rubric rows, and the views are there: garment, body, hair and face with front, back, left, right and a close-up, a scene with one non-POV and one close view.

A project lists its docs per type in `PREGATE-DOCS.md` at the root of its project files (a table: Type, Doc, Laptop path; read from there only); the checker's OK line says when a project has no list, so the gate sees that the set was the builder's choice. Code roles keep their own gate (`ship-check`, the PR table).

## Owner regression rows

yskills 2026-12-06: corrections he gave weeks ago came back in the build because they lived as notes. Every correction of his is a row in `OWNER-REGRESSIONS.md` at the root of the project files (template: [`templates/owner-regressions.md`](templates/owner-regressions.md)). `Check` is `cmd: <command>` (exit 0 passes) or `eye: <what must be seen beside Ref>`. `node scripts/pipeline-gates.mjs rows <list> [--run --root <dir>]` prints the shape problems; `--run` also runs every `cmd:` row (120 s each); only the CLI runs commands, the hook never does. [guard: test scripts/pipeline-gates.test.mjs]

A result that goes to a gate carries a rows block in its report (`PREGATE.md` or a gate file): `List: <first 8 of the list's sha256>`, then `## Owner rows` with `| ID | Verdict | Evidence |` and one line for every active row, nothing filtered by the writer. At stage `plan` (and for type `plan`) a line per row is enough, `open` included. At stage `gate` every row is `pass` with its evidence or `n/a: <why>`; a `code` result passes `eye:` rows as `n/a: no picture in this result`. The pre-gate check reads the list from the first root only; a project with no list gets no rows check and the OK line says `no OWNER-REGRESSIONS.md`. [guard: hook global/rule-guard.mjs]

A brief or relay line `Owner correction: <link of his message>` (put there by the coordinator whenever yskills corrects a result; the chat has no hook, so that step is advisory) means the fix thread posts no `Done:` until the list holds an active row whose `Source` carries that message id and whose `Old files` cell is filled (hashes, or `none, <why>`); a line with no message link is refused too. [guard: hook global/rule-guard.mjs, test scripts/owner-correction.test.mjs]

A verdict that would be counted as a pass (`post` and `record`) in a project with the list carries `Owner rows: <path>` (or its `Pre-gate:` or `Build check:` line; a path below the project files) and that report's rows block is green at its stage, or the pass is not counted and no merge follows. The report is the verdict's pre-gate file (then `Pre-gate: plan|gate <path>` names it, it needs its pre-gate `Type:`, it is read at the stage that line names, and no other file counts), the build report (`Build check: <path>` works the same), or for a code or docs PR and a plan review a file of its own under `gate/<asset>/` with `Rows type: code` or `Rows type: plan` (a plan review is read at stage `plan`). A FAIL and a project with no list are unchanged. [guard: hook global/rule-guard.mjs, test scripts/gate-rounds.test.mjs]

## Build check

yskills 2026-12-06: old files came back in a played build after the fix. A build is checked as it is played, beside the approved references. `node scripts/build-check.mjs manifest <build dir> --out <file>` gives the build id. The Playtester (game) or Tester plays that build and writes `builds/<id>/BUILD-CHECK.md` in the project files: `Build: <id>`, `Path:`, `Manifest:`, `Rows type: build`, the rows block, and `## Scenes`, one row per scene of the list's `## Build scenes`. `check <file> --root <project files> --build <dir> --run` is red on any gap; `--run` runs the `cmd:` rows, so a project's install step is that one command. `stamp` writes `build-check.json` into the build only on green. [guard: test scripts/build-check.test.mjs]

A `Done:` of a Programmer, Animator, Character TD, Playtester or Tester that names a build (a `Build:` line with an id or a path, a `builds/` path, a `.zip`, `.apk` or `.dmg`, an `.exe` or `.app` as a path; attachments included, web addresses never) carries `Build check: <path>` and that report is green and names the same build; any other `Done:` is untouched. A project with no `OWNER-REGRESSIONS.md` writes it first: the build check reads its `## Build scenes` there. The gate takes the same file as its rows report (Owner regression rows). [guard: hook global/rule-guard.mjs, test scripts/build-check.test.mjs]

## Reviewers

Reviewers run after code; `security-reviewer` on auth, payments and user input (moved here from `CLAUDE.md`, S11a).

## Gate size

The PR's size decides which checks run; the headline names it: `Gate 5/5 (S)`.
Security never drops: any PR touching user input, auth, money or secrets runs check 4.

| Size | PR | Checks |
|---|---|---|
| S | docs, skills, templates, config | 1 and one fresh `code-reviewer` (3); 2, 4, 5 n/a |
| M | code without UI; a garment move or refit with no new look (Asset PRs) | 1, 2, 3; 4 when user input, auth, money or secrets are touched |
| L | UI, auth, payments, data, migrations, launch | the full table |

Who runs it (yskills, 2026-10-18: a gate thread starts at ~114k tokens and every call re-reads it, `docs/WORKFLOW.md` Token budget): S and M run in the author thread: CI, one fresh Reviewer subagent (tier: Models line, `docs/TEAMS.md`; never the author's own pass) and the merge (Merge policy below). The author does not pick the size: the table does, and anything touching user input, auth, money, data or UI is L. The reviewer gets the diff itself (`git diff <base>...<head>`), never the author's summary of it, plus the acceptance goals and the earlier findings. At S and M each reviewer agent posts its own verdict (Rounds, Who posts); the thread waits for every reviewer it started and merges only when each has answered with the link of its verdict, because an answer without one is no verdict. At L the gate thread tells its agents that it posts, and posts one table with the lowest score and any `[important]` of its agents. A prompt for `evaluator`, `legal-reviewer` or `red-team` names the PR and its head beside the URL. A finding the author disputes goes to the coordinator, not to a second reviewer. L keeps a fresh gate thread, because it runs the preview, security and design checks. A reviewer subagent still sees only the diff, the criteria and the previous round's table.

## Owner-facing results

Owner-facing results (an image, a sheet, a build or a page to look at) of a builder, designer or animator thread at size M or L get a PASS from a separate Reviewer thread (the asset's Director: one thread for all its rounds, Rounds), started with its own brief from the coordinator and named in the brief's `Gate:` line, before yskills sees them (yskills 2026-11-12: unchecked outfit sheets and a self-briefed critic subagent reached him). A subagent passes the merge gate above, not this one; after a fix the result is gated again. A slice with no owner-facing result (a script, a CI check) says so in `Gate: n/a <why>`; the Designer's gallery and first proposals are the one exception, they go to him ungated first, so that brief's line reads `Gate: n/a owner picks first, gated only after his pick` and the gate starts on the look he picked (Design proposals reach yskills first, Rounds). [advisory] (a brief without the `Gate:` line: the start note tells the thread to ask for the Reviewer thread, as a fill at size M, as a repair at size L)

## Asset PRs (models, garments, figures, scenes)

Numbers and the real render, both (yskills 2026-11-03): the gate opens the frames it scores and the PR body links them in a `Render:` line (`scripts/pr-lessons-check.mjs` fails a scored asset PR without it).

Asset work (a garment fit or move, a body, a figure, a posed scene) has no preview URL; the evidence
replaces check 2, the rest of the table and the sizes stay as they are (clothes moved with no measurements clipped through the body, 2026-10-26). No new system.

- **Evidence:** the PR carries the Programmer's measurement file (the Done report rows of
  `docs/clothing-pipeline.md`; scenes: `character-workflow.md` step 4) and the render sheet (contact sheet, 4 angles,
  390 px and 1440 px), as files in the PR or under `/mnt/project-files/`. A missing piece or row, or a row over the
  limit, fails the PR. A sheet alone, "looks the same" or "no visual change" is no evidence.
- **Reviewer:** the one exception to "only the diff" (check 3, Who runs it): it also gets the measurement file and the
  sheet, because a `.blend` has no diff. It checks that every piece, pose and slider extreme has a row, that no row is over the
  limit, and looks at the sheet. A sheet that shows clipping the numbers do not is a fail; the Programmer re-measures
  on the laptop (`docs/WORKFLOW.md`, PC work) and attaches the new file.
- **Silhouette row (round 1 of every body, look and garment gate):** the measurement file also carries the body numbers
  the project's style sheet names (girth and gap at the heights it lists, bare and with the garment on) and the body
  preset the figure must carry, with its value. A missing preset or a number outside the style range is a hard-check
  fail at any score, before any clipping fix (2026-11-12: ten rounds on one garment scored clipping only while the
  legs read thinner than the style, and one character passed three gates without her preset).
- **Pipeline gates (hard checks, K.O. at any score; companyxy 2026-11-12, scripts in `scripts/pipeline-gates.mjs`):** (1) every character in the PR has an approved cast sheet: `node scripts/pipeline-gates.mjs sheet <SHEET.md>` is OK (measures, silhouette numbers, owner-card look lock; `docs/preproduction-workflow.md`); no sheet, no body, outfit or fit PR. (2) A fit is measured against every `BT_` preset and every `CH_` key: `node scripts/pipeline-gates.mjs fit <measure.json>` is OK. (3) Look switches: the sheet script's `look_states.json` passes `node scripts/pipeline-gates.mjs look <look_states.json>` (written by `scripts/blender/look_switches.py`), and `node scripts/pipeline-gates.mjs drivers <drivers.json>` passes on the dump of `scripts/blender/dump_drivers.py` (no dead variable, every target resolves). (4) Previews: `node scripts/pipeline-gates.mjs previews <folder>` finds no `thumb.jpg` older than a final render. (5) A downloaded garment shows its `clothes_dupe.py` line in the PR (`docs/clothing-pipeline.md`, Reuse first). (6) An asset taken from the inbox: `node scripts/pipeline-gates.mjs intake <asset dir> --inventory <measure.json>` is OK (licence note, source, a row and preview per base; `asset-intake` skill). (7) `pipeline-gates.mjs retired <DECISIONS.md> <plan, gate, handoff docs>` is OK; a RED is a fail. Each missing output is a hard-check fail.
- **Contact gate (scenes and clips, mandatory every round, even a camera-only one):** no gate score above 3/5 and no PASS (Scored gates below) without penetration mm per contact pair over all frames, 1:1 close cams on each contact, a material opacity check and a non-POV camera, with the numbers in the verdict (`roles/animator.md`, Contact gate).
- **Check 2** is shown as `evidence` in the table (the file and the sheet), not n/a.
- **Size:** a garment move or refit with no new look = M; one that changes the look, and any figure, body, character or scene PR, is L (`character-workflow.md`, step 6).
- No picture of a posed scene or a figure reaches yskills without a gate row in `gate/` that names
  its head SHA (yskills, 2026-10-11: bed shots with the duvet cutting through the body, no check
  had run). The criteria for a scene come from the plan that introduced it, machine checks first,
  a human-eye pass second; a posed shot from the Programmer alone is a draft.
- A figure or scene PR that fails the same item in two rounds is not re-gated until the Programmer
  attaches the diagnosis (`character-workflow.md`, step 4).

## Game PRs: play before look

vacation-game, 2026-11-12: the night market got 24+ look rounds while the walk had no first-person
view, no mouse look and every NPC stood still; yskills found it, not the gate. On a game PR that
changes play, the playtest report (`roles/playtester.md`) passes its Controls and World life rows
before any look round (design-critic, a scored look gate, a vote card) starts on that build; a look
round on a build whose report fails or is missing is not run. `playtest-check.mjs` holds the rows.

Phone and budget (vacation-game 2026-11-30, #818: the game did not start on a phone and PR #83 shipped 44 MB against the
20 MB first-load budget). Every game PR's verdict states the three lines of `npm run phone` on its preview (`publish/templates/new-game`,
`scripts/phone.mjs`; an older game copies it): phone boot, walking fps, first-load MB. A missing line or any problem it lists is a FAIL (a first load over 20 MB needs a streaming plan named in the PR),
as is a game PR that changes play with no playtest report on its commit. [guard: test mods/setup-skills/skills/publish/templates/new-game/test/phone-verdict.test.mjs, test mods/setup-skills/skills/publish/templates/new-game/test/browser/phone-frame.fixtures.mjs (real Chromium fixtures in CI), test scripts/new-project.test.mjs] A game PR that adds a player-facing system (people, vehicles, crowd, camera, weather) under `Level: n/a` is a FAIL at
the gate whatever its size: the brief check cannot tell, the gate can ([`TEAMS.md`](../../../docs/TEAMS.md), A level). [advisory]

## Scored gates (the score rule)

The one home of the score rule (yskills 2026-11-04: "4.5, then 2 more tries for 5/5, render the
highest"). It applies to every gate that scores out of 5: scenes, clips, stills, bodies, figures,
looks, the video and social Critic, any picture or taste gate. The five pass/fail PR checks above
have no half points and stay at 5/5.

1. **Rubric.** The gate scores a fixed, numbered rubric written before round 1 (for scenes the
   five rows of `two-figure-scenes.md`: contact, body, hands, picture, motion), each row with its
   measured numbers, scored 0 to 5 in half points. The score is the exact mean of the rows, two decimals in the headline; a row is never reworded between rounds.
2. **Hard checks (K.O.).** Some checks pass or fail whatever the score: face lines intact (the
   project's face-line check, e.g. `FACE_LINES3`), no interpenetration over the contact limit
   (Contact gate, Asset PRs above), no VRoid face stickers, no missing evidence, and every
   must-pass check the project's plan names. A version that fails one is not eligible, at any
   score.
3. **Same view every round.** A re-gate scores the same cameras and frames as the round before,
   with old | new side by side on one sheet; a new camera may be added, never swapped in.
4. **Judge noise.** One judging is noisy (LLM-as-a-judge, Zheng et al. 2023: position and
   verbosity bias; repeated sampling, Wang et al. 2023). So: in an old | new sheet the judge sees
   both orders (A|B and B|A) and a verdict that flips with the order is a tie; when a decision
   hangs on 0.5 or less (a score of 4.0 to 4.5, or the pick between two eligible versions), a
   fresh judge scores the same sheet two more times and the median counts. Never judged by the
   version's author.
5. **PASS = at least 4.5/5 and every hard check green.**
6. **After a PASS: at most 2 more fix rounds** to reach 5/5; 5/5 ends them at once. A fix
   round that drops any rubric row against the PASS version is flagged in the verdict as a
   regression (row, old, new); it can still win only on a higher total with every hard check
   green.
7. **Pick and go.** When the fix rounds end (5/5 reached, or the second extra round scored),
   the eligible version with the highest score goes on (render, bake, merge); on a tie the newer
   one. Nobody waits for yskills' OK: the check strip is posted to him, the
   pick is the go, his veto stops it at once and is final.
8. **Under 4.5** the counter below applies (3 rounds, 3 more on a new plan, then a card); the two rounds
   after a PASS are numbered in it too but need neither.

The verdict names: round, rubric rows with numbers, hard checks, score (and the median runs, if
any), PASS or not, regressions, the picked version and why.

## Mode: probe or product

`PLAN.md` says `Mode: probe` until the first paying user; the operator (or the weekly routine,
whichever sees that payment first) switches it to `Mode: product`. Until someone pays, gate rounds go to finding out whether anyone will:

| # | Probe mode |
|---|---|
| 1, 2 | as above |
| 3 | the ship-check review, when its agent posted the gate verdict on this head; no second reviewer |
| 4 | `security-reviewer` whenever the PR touches logins, payments, secrets or stores anything a user typed (emails, notes, journal entries); `red-team` only on the last PR before launch |
| 5 | `legal-reviewer` when public pages, forms, tracking or embeds change; `design-critic` only on the probe slice and the last PR before launch |

No `Mode:` line in `PLAN.md` means product mode. Product mode is the full table above. A report in probe mode says `Mode: probe` below its two opening lines.

**Preview test:** check 2 opens the live preview. Screenshots are for UI only: the Programmer's
390 px and 1440 px set from the preview is the one `design-critic` uses; the evaluator adds a
screenshot only for a failed criterion or the journey run. A change without UI is proven by test
output or a live check.
Roblox projects have no preview URL: play the test place through the Studio MCP server and
`screen_capture` it (`toolbox/catalog/roblox.md`, The loop).

**The `journey` status (every project PR).** It is posted only by the project's own `journey.yml` (it runs
on every PR by itself, `pull_request_target`, built-in `GITHUB_TOKEN`): `n/a` when the PR changes only docs, tests or `.github/` files, else green
after the PR's preview served its head and the default branch's `npm run journey` passed there on a phone
profile (`publish` skill, Preview journey). Anything else, Nuxt `app/`, `server/`, configs, `package.json`,
runs the journey. A PR workflow can post a `journey` status with the same token (and overwrite a red), so a
green tick in the UI proves nothing. **Check 1 runs `verify`:** put `{"sha": <the head sha>, "base": <the PR's base ref>, "default_branch": <the repo's>, "statuses": <the head's commits/<sha>/statuses>, "run": <actions_get get_workflow_run of the run its newest journey status links to>}` on stdin of `node scripts/journey.mjs verify`. It passes only when
the newest `journey` status is a success created by `github-actions[bot]` that links to a run of `.github/workflows/journey.yml` from `pull_request_target` in the same repo, titled `journey <head sha>`, for that head and finished green, and the PR targets the default branch; a missing, pending, red or forged one is not 5/5. Until a branch ruleset requires the status on the
project repos, `verify` is the gate. When the description says the PR changes journey files, the Tester
reads them (they run only after the merge) and runs the new journey by hand in check 2 (incident
2026-10-26: three gated PRs passed on local `verify` while the preview was broken).

**No preview URL is not a pass.** Check 2 runs on the branch's Worker Preview. A PR without one
(the Deploy or Preview command isn't set up, `publish` §A new project) is not 5/5: the gate stops
and the operator fixes the deploy first. A flow that depends on mail (a confirm link, a mailed
cancel) passes check 4 only where mail is configured in that environment, else the flow is off.

To confirm a Preview serves the PR head, read its `/api/config`: `commit` must equal the head SHA. A
local `npm run verify` leaves `src/commit.js` alone (only Workers Builds and CI write it), so a dirty
tree after it is a real change.

**No preview yet or any more:** the scaffold PR (before Workers Builds is connected) needs CI
only. Once branch builds are off (live payment keys, `publish` skill), check 1 is CI only and the
gate runs the PR's build locally (`wrangler dev`) for checks 2, 4 and 5.

## Merge policy (the one source)

Under auto-run the gate merges (squash) every PR at 5/5: launch, live money and
claude-setup PRs included (yskills, "merge everything", 2026-10-06). That merge is the approved
production deploy. `global/settings.json` tells auto mode the gate review is the review
(`docs/permissions.md`). The thread that ran the gate merges right after the PASS, with the counter's `merge` (Rounds), the one way to merge; yskills is asked to merge nothing (yskills 2026-11-22). If a merge is still refused, the gate reports it once in the
thread and to the coordinator and goes on with the next PR; it tries no other way. Other files say
this in one line and point here. A scene, figure or other asset PR judged by a scored gate
merges once Scored gates has picked its version (after the fix rounds end); that pick counts as
5/5 here.

How to undo a merge, by kind of change (write the line into the PR's "undo" line):

| Change | Undo |
|---|---|
| Code, Worker deploy | Cloudflare dashboard → Worker → Deployments → roll back to the previous version, or revert the PR and merge it |
| D1 migration | D1 Time Travel restores the database to a minute before the deploy (`wrangler d1 time-travel restore <db> --timestamp=<ISO>`); migrations stay additive so a code rollback works without it |
| Row in the HQ db | `ArtifactData` set the row back to its previous value (the PR comment quotes it) |
| Key or secret | rotate it in the provider's dashboard, then set the new value on the Worker |
| Docs, skills, templates | revert the PR |

## Rounds

- **Pass:** with a `features.json` (apps) commit the evaluator's verdict into it (`passes`); merge main into the branch if it moved; wait for CI; merge. Neither commit costs a new round.
- **One batch at the merge:** the events (`pr-<repo>-<number>` `pr_merged`, `gate-<repo>-<number>` `gate_passed`), `projects/<id>`, the `team/*` rows and `phases`, every doc stamped `at`.
- **Live check after the merge:** within 15 minutes live `/api/config` names the merge commit (`send_later` for the wait). Not there: run the `build-logs` workflow (`cancel` for builds stuck over 10 min), tell the thread and the coordinator, post no `Done:` line. Then one lessons step (`docs/WORKFLOW.md`, Learning).
- **Last PR before launch:** the operator posts brief (c) with the table; live keys yskills still owes stay a key card, the site goes live anyway.
- **Below the bar:** the blocking findings go into the verdict comment; the next round re-runs the failed checks with fresh agents on the new head.
- **A head is frozen while its gate or playtest runs:** the request names the head sha, the gate's report opens with the headline and names the sha it judged on the next line, and the builder pushes nothing to the PR branch until the verdict; two different shas mean a new head and a new round. [advisory]
- **Design proposals reach yskills first, ungated** (yskills 2026-12-01): the Designer's gallery and first proposals (`roles/designer.md`, Gallery first) go to him directly, each as one card, with no gate round, no score and no Director before his pick. Rounds start on the look he picked. [guard: test scripts/guards.test.mjs]
- **Plan reviews are pass/fail, once.** (yskills 2026-11-13) One list, no score, no rounds, no Director; a second FAIL goes to him as one card. [guard: test scripts/guards.test.mjs]
- **A PASS needs no OK from yskills** (yskills 2026-11-12): the work goes on, the PR merges, he gets the PASS line with its report as information. He is asked only by the round-7 card, for a taste call and for the ask-first list (`docs/permissions.md`).
- **Plan high, build cheap, gate high** (yskills 2026-11-15): the Planner names per known error the script that already solved it, the builder executes only those steps, a fresh reviewer gates each piece. A piece that fails twice goes to the item's senior (its planner), and a fresh gate judges it.
- **One Director thread per asset** (yskills 2026-12-01): for owner-facing results and named assets ONE Reviewer thread, the Director (`docs/TEAMS.md`, Models line), carries every gate round of the asset, its re-plan included, reached with `message_thread`; no new reviewer thread per round. Fresh judges are `Agent` subagents inside it, given the rubric, the frames and the last table, never the earlier verdicts' prose. Every FAIL lists numbered fixes, each with tile and location. [guard: test scripts/guards.test.mjs]
- **Picture card first** (yskills 2026-11-12): a new hub, start screen, main menu or art style is shown to him as ONE card of 2 or 3 directions with references from current games (`roles/designer.md`, Vote cards) before any build. A PR that names one carries `Picture card: <cmsg link>`, or `Picture card: none, because <reason>` for work on one that exists. [guard: hook global/gate-rounds.mjs]
- **Bar:** 4.5, at 4.8 when important; one `[important]` holds for the whole PR, and a PR that changes the check itself (`global/`, `cloud/`, workflows) is important. A round is one judged commit; rounds 1 to 3 are free. [guard: test scripts/gate-rounds.test.mjs]
- **A fail stays open until a later pass answers it.** A reviewer agent's pass on the head answers the open fails of its own type on other commits; a separate session's pass answers those its report names on a line `Answers: <link> <link>`. So on the next commit only those judge again who failed. A merge needs no open fail and one pass that fits the head. [guard: test scripts/gate-rounds.test.mjs]
- **Who posts:** a reviewer agent its own verdict, in any thread, with `--as <its type>`; the thread that started it never posts for it. Else a gate role or a session that built nothing in the PR. Where the hook does not see which agent calls, a separate Reviewer thread posts; where a commit of the PR names no session, one on the laptop. [guard: test scripts/gate-rounds.test.mjs]
- **The grant:** `post`, `record`, `replan` and `card` write only with the grant that the hook leaves for the call it checked: one call, 120 seconds, the same session, verb, PR, `--as` type and `--round`. So a spelling that hides a call from the hook writes nothing, and neither does a session without hooks; `merge` and `status` need none. [guard: test scripts/gate-rounds.test.mjs]
- **Fit:** a merge of main or a changed `passes` keeps the pass, any other change of the PR needs a new round. [guard: test scripts/gate-rounds.test.mjs]
- **By hand:** a typed pass is not read. A typed fail and a changed verdict are open fails until a separate session answers them, or their writer restores or deletes the comment. [guard: test scripts/gate-rounds.test.mjs]
- **Limits:** it stops mistakes, not intent: a thread can still write a grant file with a hidden command, run a changed copy of the counter, have an agent post a text it wrote or give `card` an id that is no card. A grant that its call did not use stays open for its 120 seconds. A `gh pr merge` in a spelling that hides it is not seen; only GitHub's lock (#1014) closes that. The counter does not see a reviewer that is still running, a fail its agent did not post, a deleted verdict or a base branch that moves between the check and the merge, and it does not know which reviewers a PR needs (the table above does). An `[important]` first said by the pass of round 4 asks for no re-plan. No waiver: only yskills merges a version below the bar, on GitHub.

### The counter

`node ~/.claude/claude-setup/gate-rounds.mjs <verb> <owner/repo#n>` reads the verdicts from the PR's own comments, the same in every session, and is the one way to merge. Every verb but `status` is one plain call: that path, then plain words or quoted text, with no variable, glob, pipe, redirect or second command. [guard: hook global/gate-rounds.mjs]

| Verb | Does |
|---|---|
| `status` | whether the PR passes on this head and from which score, each open fail with its link and who can answer it, and whether the next round may run; run it before you start a reviewer |
| `post --body-file <f>` | posts the report ([`reviewer.md`](roles/reviewer.md), Report) and writes the round, the fails it answers and a check sum; `[important]` for auth, payments, data or launch; an agent adds `--as <its type>` |
| `merge [--squash, --merge or --rebase] [--delete-branch]` | merges when no fail is open and a pass fits the head |
| `replan --plan <file>` | opens rounds 4 to 6: goal, what changes with numbers, what to stop. From a gate role, a Planner or a Designer that did not build the PR; with `--why "<reason>"` on Opus or an unknown model, else on Fable |
| `card --ref <cmsg id> [--round <n>]` | opens three more rounds after ONE card to yskills: why it fails, 2 or 3 ideas, one recommended, which the work goes on with. A yes given elsewhere: his whole message is `Runde <n> für <repo>#<pr>`, a laptop thread starts on it and names its id with `--round <n>`: that one round (#1068) |
| `record --body-file <f>` | the same count for a named asset (a video, an image set), where the last round decides; an agent adds `--as <its type>` |

**Important or hard PRs** (auth, payments, migrations, secrets, the last one before launch, a second round) come with three plain lines for yskills to read afterwards: what changed, what could break, how to undo it.

```
Gate <score>/5 (<size>)
Judged head <40 hex>
1 CI + Workers Builds .. pass  <run links>
2 Evaluator ............ pass  <n>/<n> criteria
3 Code review .......... pass
4 Security / red team .. pass | n/a
5 Design / legal ....... pass | n/a
```

A gate thread reads the PR diff, PLAN.md and features.json only, and skips what the builder skips ([`run.md`](run.md), step 5).

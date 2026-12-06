# The 5/5 gate

A gate runs this on one PR: size S and M in the author thread, size L in a fresh gate thread (see Gate size); in a plain chat the operator, always with fresh subagents.
Five pass/fail checks, never a star score: judges grade their own team's work too kindly, so each
check is a hard yes or no from someone who didn't write the code.

| # | Check | Who | Gets only | Applies |
|---|---|---|---|---|
| 1 | CI (its `floor-guard` step fails a skipped or deleted test, fewer assertions, a new suppression; a `floor-ok:` commit waives it, so judge the reason) and `Workers Builds: <worker>` green on the head SHA; in a private repo (Actions off, `publish` skill) the same checks run locally on the head SHA and the gate reads their output | check runs, or the local run's output | | always |
| 2 | Every acceptance criterion passes on the preview; for an app with changeable items also the Designer's `design/INTERACTIONS.md` walked end to end as journeys (not single routes) on the real build at 320, 390 and 1440 px (320 is walked, not screenshotted), reload, back and undo included (unit checks alone do not pass) | `evaluator` | the head SHA's preview URL (from the Workers Builds check or Cloudflare's PR comment), the slice's criteria | always |
| 3 | Nothing blocking | a **fresh** Reviewer subagent, the `code-reviewer` agent file (the builder's last ship-check pass counts if its report names this head SHA) | the diff, the slice goal in 2 sentences; it also reads the PR body's `Lessons:` line and fails the check when the named home does not hold the lesson or the "none, because" reason is not true (CI only checks the shape) | always |
| 4 | Nothing blocking, no CRITICAL/HIGH | `security-reviewer` on the diff; `red-team` on the preview | the diff; the preview URL and routes | auth, payments, user input or secrets touched; red team always on the last PR before launch |
| 5 | Nothing blocking | `design-critic`, run by a fresh subagent, never by the PR's author (the Programmer roster lacks it on purpose; an author's own pre-check, `ui-review`, is not check 5); `legal-reviewer` when pages, forms, tracking, embeds or AI output change | phone and desktop screenshots, the preview URL | UI changed (fails when `ui-review/scripts/design-check.mjs` fails: no Direction citing three captures in `design/reference/`, no palette with passing text pairs, no type scale or no `## Bar` ([`roles/designer.md`](roles/designer.md), Art direction first); when `design-critic` names any [`SLOP.md`](../ui-review/SLOP.md) pattern; or the PR body has no design-vote line; the evaluator checks each `## Bar` item on the preview); `legal-reviewer` always on the last PR before launch |

A check that doesn't apply passes; say "n/a" in the table. A reviewer verdict in checks 3 to 5 without quoted lines, the test-gap answer and a `Not judged:` list is not a pass ([`roles/reviewer.md`](roles/reviewer.md), Report).

## Prior art at the gate

yskills 2026-11-30: planners and builders rebuilt instead of reusing proven recipes. Every plan and hand-in names its prior-art list: a plan its `## Prior art` section ([`roles/planner.md`](roles/planner.md), Prior art first), a code PR its body's `Prior art:` line, an asset hand-in its pre-gate file's Recipe row (below). One without it goes back unscored and the round does not count. A FAIL: a result that skips a recipe with an earlier gate PASS for the same kind of job and lists it nowhere as `not reused: <why>`, and a replaced recipe whose old step is missing from `## Carried over`. [advisory]

## Lock before an expensive step

Before any costly simulation, bake or final render, the pose or shape is locked: the cheap state (a pose, a blocking strip, a shape) sits beside its reference on one side-by-side sheet and a gate passes it. The lock is a `LOCK.md` beside the sheet: `Lock: PASS`, `Reference: <path>`, `Sheet: <side-by-side sheet>`, `Gate: <verdict link or path>` (`node scripts/prior-art.mjs lock <file>`). The Reviewer who passed the sheet writes the file, one per job and plan. The job runner refuses an expensive job without a green plan and lock (`docs/pc-claude-user.md`, Long laptop jobs); a final render or bake that ran under `--cheap` is a FAIL at its gate. [guard: scripts/laptop-job.mjs, test scripts/prior-art.test.mjs]

## Before a builder asks for a gate (the pre-gate file)

A builder of an asset or a scene (Animator, Character TD) writes one pre-gate file per asset, `PREGATE.md` next to its gate pictures in the project files, and hands in with a line `Pre-gate: plan <path>` or `Pre-gate: gate <path>` (GameDev 2026-11-15, yskills: "diese Fehler hatten wir doch alle schon"). `node scripts/pipeline-gates.mjs pregate <file> --stage plan|gate --root <project files folder>` prints OK or the problems; the hook runs the same check on every hand-in: a `Done:` post, a `Gate request:` line, a message with a picture or a video. A plan goes to its gate with a `Gate request:` line and stage plan; a `Done:` post and every picture need stage gate. [guard: hook global/rule-guard.mjs]

1. **Recipe.** The passed recipe the job copies, as a line copied word for word from the project's proven list, with the asset that passed and its score. When none passed the row says `none, searched <docs>` and the plan gate judges the new route.
2. **Pitfalls.** Five rows or more, each a line copied from the project's Don't, pitfall and lessons lists or from the gate files of the passed comparable asset, each with the number or the picture that checks it; a project with fewer written pitfalls fills up with `none, searched <docs>` rows. Each quote is used once. Each doc that the project's `PREGATE-DOCS.md` lists for this type is quoted at least once; a laptop doc is quoted from its copy in the project files.
3. **Before the build gate.** Each row is ticked, the self-score is 4.8 or more with its rubric rows, and the views are there: garment, body, hair and face with front, back, left, right and a close-up, a scene with one non-POV and one close view.

A project lists its docs per type in `PREGATE-DOCS.md` at the root of its project files (a table: Type, Doc, Laptop path; read from there only); the checker's OK line says when a project has no list, so the gate sees that the set was the builder's choice. Code roles keep their own gate (`ship-check`, the PR table).

## Owner regression rows

yskills 2026-12-06 (game project): corrections he gave weeks ago came back in the build because they lived as notes. Every correction of his is a row in `OWNER-REGRESSIONS.md` at the root of the project files (template: [`templates/owner-regressions.md`](templates/owner-regressions.md); columns ID, Date, Owner said, Source, Applies, Check, Ref, Old files, Status). Rows only grow: ids are never reused or deleted, and only he retires one. `Check` is `cmd: <command>` (exit 0 passes) or `eye: <what must be seen beside Ref>`; `Old files` holds the sha256 of each file the fix replaced, or `none, <why>`. `node scripts/pipeline-gates.mjs rows <list> [--run --root <dir>]` prints the shape problems, and with `--run` runs every `cmd:` row (120 s each, from `--root`; a `|` inside a command is written `\|`); only the CLI runs commands, the hook never does. [guard: test scripts/pipeline-gates.test.mjs]

A result that goes to a gate carries a rows block in its report (`PREGATE.md` or a gate file): `List: <first 8 of the list's sha256>`, then `## Owner rows` with `| ID | Verdict | Evidence |` and one line for every active row, nothing filtered by the writer. A report with no pre-gate `Type:` names its type in a line `Rows type: code|plan|build`. At stage `plan` (and for type `plan`) a line per row is enough, `open` included. At stage `gate`: `pass` with a picture or video file that exists (`eye:`) or the command's OK line (`cmd:`), or `n/a: <why, 10+ characters>` only when `Applies` names neither `all` nor this type; a `code` result quotes the `OK rows: <n> active, <m> retired, list <sha8>, <k> commands run` line of `rows --run` (only `--run` prints the count) for the current list, runs every `cmd:` row (no `n/a`), and passes `eye:` rows as `n/a: no picture in this result`; a `build` report never uses `n/a`. `open`, `fail` and a `List:` hash of an older list are red. The pre-gate check reads the list from the first root only; a project with no list gets no rows check and the OK line says `no OWNER-REGRESSIONS.md`. [guard: hook global/rule-guard.mjs]

A brief or relay line `Owner correction: <link of his message>` (put there by the coordinator whenever yskills corrects a result; the chat has no hook, so that step is advisory) means the fix thread posts no `Done:` until the list holds an active row whose `Source` carries that message id and whose `Old files` cell is filled (hashes, or `none, <why>`); a line with no message link is refused too. [guard: hook global/rule-guard.mjs, test scripts/owner-correction.test.mjs]

A verdict that would be counted as a pass (the comment tool, `post` and `record`) in a project with the list carries `Owner rows: <path>` (or its `Pre-gate:` or `Build check:` line; a path below the project files) and that report's rows block is green at its stage, or the pass is not counted and no merge follows. The report is the verdict's pre-gate file (then `Pre-gate: plan|gate <path>` names it, it needs its pre-gate `Type:`, it is read at the stage that line names, and no other file counts), the build report (`Build check: <path>` works the same), or for a code or docs PR and a plan review a file of its own under `gate/<asset>/` with `Rows type: code` or `Rows type: plan` (a plan review is read at stage `plan`). A FAIL and a project with no list are unchanged. [guard: hook global/rule-guard.mjs, test scripts/gate-rounds.test.mjs]

## Build check

yskills 2026-12-06: old files came back in a played build after the fix. A build is checked as it is played, beside the approved references. `node scripts/build-check.mjs manifest <build dir> --out <file>` gives the build id (first 12 of the sha256 over path, size and sha256 of every file; `build-check.json` and `build-id.txt` left out). The Playtester (game) or Tester plays that build and writes `builds/<id>/BUILD-CHECK.md` in the project files: `Build: <id>`, `Path:`, `Manifest:`, `Rows type: build`, the rows block (every row `pass`, never `n/a`), and `## Scenes` with `| Scene | Screenshot | Ref | Sheet | Verdict |`, one row per scene of the list's `## Build scenes`, its `Ref` as the list has it, the sheet a file of its own with the screenshot beside the Ref, every verdict `pass`. `check <file> --root <project files> --build <dir> --run` is red on any gap, when the build changed after it was played, and on a file whose sha256 stands in an active row's `Old files`; `--run` runs the `cmd:` rows, so a project's install step is that one command. `stamp` writes `build-check.json` into the build only on green. [guard: test scripts/build-check.test.mjs]

A `Done:` of a Programmer, Animator, Character TD, Playtester or Tester that names a build (a `Build:` line with an id or a path, a `builds/` path, a `.zip`, `.apk` or `.dmg`, an `.exe` or `.app` as a path; attachments included, web addresses never) carries `Build check: <path>` and that report is green and names the same build; any other `Done:` is untouched. A project with no `OWNER-REGRESSIONS.md` writes it first: the build check reads its `## Build scenes` there. The gate takes the same file as its rows report (Owner regression rows). [guard: hook global/rule-guard.mjs, test scripts/build-check.test.mjs]

## Reviewers

Reviewers run after code; `security-reviewer` on auth, payments and user input (moved here from `CLAUDE.md`, S11a).

## Gate size

The PR's size decides which checks run; the headline names it: `Gate 5/5 (S, round <n>)`.
Security never drops: any PR touching user input, auth, money or secrets runs check 4.

| Size | PR | Checks |
|---|---|---|
| S | docs, skills, templates, config | 1 and one fresh `code-reviewer` (3); 2, 4, 5 n/a |
| M | code without UI; a garment move or refit with no new look (Asset PRs) | 1, 2, 3; 4 when user input, auth, money or secrets are touched |
| L | UI, auth, payments, data, migrations, launch | the full table |

Who runs it (yskills, 2026-10-18: a gate thread starts at ~114k tokens and every call re-reads it, `docs/WORKFLOW.md` Token budget): S and M run in the author thread: CI, one fresh Reviewer subagent (tier: Models line, `docs/TEAMS.md`; never the author's own pass) and the merge (Merge policy below), with the table headline in the PR. The author does not pick the size: the table does, and anything touching user input, auth, money, data or UI is L. The reviewer gets the diff itself (`git diff <base>...<head>`), never the author's summary of it, plus the acceptance goals and the earlier findings, and the thread that runs the gate (the author at S and M, the gate thread at L) posts the Reviewer's verdict in full and unedited as a PR comment; a finding the author disputes goes to the coordinator, not to a second reviewer. L keeps a fresh gate thread, because it runs the preview, security and design checks. A reviewer subagent still sees only the diff, the criteria and the previous round's table.

## Owner-facing results

Owner-facing results (an image, a sheet, a build or a page to look at) of a builder, designer or animator thread at size M or L get a PASS from a separate Reviewer thread (the asset's Director: one thread for all its rounds, Rounds item 7), started with its own brief from the coordinator and named in the brief's `Gate:` line, before yskills sees them (yskills 2026-11-12: unchecked outfit sheets and a self-briefed critic subagent reached him). A subagent passes the merge gate above, not this one; after a fix the result is gated again. A slice with no owner-facing result (a script, a CI check) says so in `Gate: n/a <why>`; the Designer's gallery and first proposals are the one exception, they go to him ungated first, so that brief's line reads `Gate: n/a owner picks first, gated only after his pick` and the gate starts on the look he picked (Design proposals reach yskills first, Rounds). [advisory] (a brief without the `Gate:` line: the start note tells the thread to ask for the Reviewer thread, as a fill at size M, as a repair at size L)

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
  legs read thinner than the style, and one character passed three gates without her preset; `docs/LESSONS-2026-11-12.md`).
- **Pipeline gates (hard checks, K.O. at any score; companyxy 2026-11-12, scripts in `scripts/pipeline-gates.mjs`):** (1) every character in the PR has an approved cast sheet: `node scripts/pipeline-gates.mjs sheet <SHEET.md>` is OK (measures, silhouette numbers, owner-card look lock; `docs/preproduction-workflow.md`); no sheet, no body, outfit or fit PR. (2) A fit is measured against every `BT_` preset and every `CH_` key: `node scripts/pipeline-gates.mjs fit <measure.json>` is OK. (3) Look switches: the sheet script's `look_states.json` passes `node scripts/pipeline-gates.mjs look <look_states.json>` (written by `scripts/blender/look_switches.py`), and `node scripts/pipeline-gates.mjs drivers <drivers.json>` passes on the dump of `scripts/blender/dump_drivers.py` (no dead variable, every target resolves). (4) Previews: `node scripts/pipeline-gates.mjs previews <folder>` finds no `thumb.jpg` older than a final render. (5) A downloaded garment shows its `clothes_dupe.py` line in the PR (`docs/clothing-pipeline.md`, Reuse first). (6) An asset taken from the inbox: `node scripts/pipeline-gates.mjs intake <asset dir> --inventory <measure.json>` is OK (licence note, source, a row and preview per base; `asset-intake` skill). Each missing output is a hard-check fail.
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

Phone and budget (vacation-game 2026-11-30, #818: the game did not start on a phone and PR #83 shipped 44 MB of
crowd textures against the 20 MB first-load budget). Every game PR's verdict states three lines from its preview:
it boots on a phone profile (Playwright `devices['iPhone 13']`: WebGL up, first frame drawn, no console error),
the fps over 10 s of walking there, and the first-load MB against `game-3d` (Perf budget, Asset budgets). A missing
line or a failed boot is a FAIL, as is a game PR that changes play with no playtest report on its commit. A first load over 20 MB
with no streaming plan (what loads after first play, named in the PR) is a FAIL, and so is an fps under the floor of 20 on the phone profile
(a floor on SwiftShader, not a target). The three lines are the output of `npm run phone` (`publish/templates/new-game`, `scripts/phone.mjs`;
an older game copies it). [guard: test .claude/skills/publish/templates/new-game/test/phone-verdict.test.mjs, test .claude/skills/publish/templates/new-game/test/browser/phone-frame.fixtures.mjs (real Chromium fixtures in CI), test scripts/new-project.test.mjs] A game PR that adds a player-facing system (people, vehicles, crowd, camera, weather) under `Level: n/a` is a FAIL at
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
8. **Under 4.5** the hard round counter below applies (3 rounds, a Fable director for 3, then a card); a
   round after a PASS is numbered in the same counter but needs no director or card.

The verdict names: round, rubric rows with numbers, hard checks, score (and the median runs, if
any), PASS or not, regressions, the picked version and why.

## Mode: probe or product

`PLAN.md` says `Mode: probe` until the first paying user; the operator (or the weekly routine,
whichever sees that payment first) switches it to `Mode: product`. Until someone pays, gate rounds go to finding out whether anyone will:

| # | Probe mode |
|---|---|
| 1, 2 | as above |
| 3 | the builder's ship-check report, when it names this head SHA; no fresh reviewer |
| 4 | `security-reviewer` whenever the PR touches logins, payments, secrets or stores anything a user typed (emails, notes, journal entries); `red-team` only on the last PR before launch |
| 5 | `legal-reviewer` when public pages, forms, tracking or embeds change; `design-critic` only on the probe slice and the last PR before launch |

No `Mode:` line in `PLAN.md` means product mode. Product mode is the full table above. The headline names the mode: `Gate 5/5 (probe, round <n>)`.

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
production deploy. `global/settings.json` allows the merge and tells auto mode the gate review is
the review (`docs/permissions.md`). The thread that ran the gate merges right after the PASS; yskills is asked to merge nothing (yskills 2026-11-22). If a merge is still refused, the gate reports it once in the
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

- **5/5:** with a `features.json` (apps), commit the evaluator's verdict into it (`passes`) on the PR
  branch, wait for check 1 on that commit (a commit touching only `features.json` doesn't restart
  checks 2-5); a repo without one (a game starter, claude-setup) skips that and only posts the table
  below as a PR comment. Then:
  - **Pull main first.** If main moved since the branch was cut, merge main into the branch and
    wait for CI again before merging: in the HQ run six slices edited one `dashboard.html`, and a
    merge without the pull would have dropped the previous slice's work.
  - **One batch at the merge:** write the events (`pr-<repo>-<number>` `pr_merged`, `gate-<repo>-<number>` `gate_passed`) together with `projects/<id>`, the `team/*` rows and `phases`, every doc stamped `at`, so XP and rows never disagree.
  - **Every PR**, launch, live money and claude-setup included: the gate merges it (squash). A
    refused merge: Merge policy above.
  - **Live check after the merge** (incident 2026-10-26: ~3 h of social merges never deployed):
    the merge is not done until live serves it. Within 15 minutes, read live `/api/config`; its
    `commit` must equal the merge commit on `main` (`send_later` for the wait, never a sleep). Not
    there: run the `build-logs` workflow (`cancel` for builds stuck over 10 min), say so in the
    thread and to the coordinator, and post no `Done:` line. `deploy-watch.yml` checks every
    project every 15 minutes as the net behind this and opens a `deploy-drift` issue.
  - **After the merge:** one lessons step (`docs/WORKFLOW.md`, Learning): save a lesson only if
    the next thread would repeat the mistake, mechanical ones as a check, prune what a check covers.
- **Last PR before launch:** the operator posts brief (c) with the table; the gate merges at 5/5
  (auto-run, launch included). Live keys yskills has not set yet stay a key card; the site goes
  live without them.
- **Less:** post the blocking findings as one PR review and stop; the builder fixes them and the next round re-runs the failed checks with fresh agents on the new head.
- **A head is frozen while its gate or playtest runs** (yskills 2026-11-10, vacation-game): the request names the head sha, the gate's report opens with the headline and names the sha it judged on the next line (the counter also reads a headline that follows one `Judged head <sha>` line; further down it is refused, "headline first"), and the builder pushes nothing to the PR branch until the verdict; two different shas mean a push in between, which is a new head and a new round. [advisory]
- **Design proposals reach yskills first, ungated** (yskills 2026-12-01, anime-filter: design options went through gate rounds 5 to 6 before he saw any): the Designer's lettered gallery of existing projects and its own proposals (`roles/designer.md`, Gallery first) go to him directly, each as one card (gallery first, proposals after his letters), with no gate round, no score and no Director before his pick. A gate round on a design starts on the look he picked, never on options he has not seen. [guard: test scripts/guards.test.mjs]
- **Plan reviews are pass/fail, once.** (yskills 2026-11-13, C1 card.) A plan is reviewed once against one pass/fail list; no score, no rounds, no Director. A second FAIL goes to him as one card. Scores, rounds 1 to 6 and the Director stay for pictures, looks and code.
- **A PASS needs no OK from yskills** (yskills 2026-11-12 16:43: "Es braucht mein OK nicht wenn gate bestanden, nur wenn 3 mal
  falsch und dann nochmal 3 mal mit Fable-Eingriff"). A passed gate (plan review, asset, scene or PR) is the go: the work goes on,
  the PR merges, and he gets the PASS line with its report, as information. He is asked only by the round-7 card of the counter
  below, for a taste call (a look, a body, a picture card) and for the `docs/permissions.md` ask-first list; his veto stops
  anything at once. No thread or coordinator posts a "passt das?" or waits for a release after a PASS.
- **Plan high, build cheap, gate high** (yskills 2026-11-15, CompanyXY): the Planner writes the step list and names, per known error, the script that already solved it in a gate-passed piece (adapt it); the builder executes only those steps; a fresh reviewer gates each piece at the score rule (4.5, 4.8 important); tiers: `docs/TEAMS.md`, Models line. A piece that fails twice is not sent to the same builder a third time: the hard step is done by the item's senior (the planner of that piece), and a fresh gate judges it; the reviewer only gates; the counter below still counts every round.
- **The hard round counter** (yskills 2026-11-12, vacation-game: a shell PR ran 11 rounds instead of 6, nothing counted, the
  coordinator released rounds itself, the gate asked to merge at 4.2; the one home of the round limit, every other file links
  here; was "up to 6 rounds", 2026-10-26). A hook counts, not text: `global/gate-rounds.mjs` keeps one ledger per asset (a PR
  `owner/repo#n` or a name) in `/mnt/project-files/gate/`, and `global/rule-guard.mjs` checks it on every gate post, merge and
  thread brief, so no thread and no coordinator can release a round. Every gate post, pass or fail, starts with the headline
  `Gate <score>/5 (<size>, round <n>)`, plus `[important]` for auth, payments, data or launch.
  1. **Rounds 1 to 3** (pictures, looks and code only) run at the score rule: pass at 4.5, at 4.8 when the PR is important (5/5 for the pass/fail checks).
  2. **Rounds 4 to 6** run only after a **Fable director** (`docs/TEAMS.md`, Models line) re-planned: the asset's Director thread (item 7) does it; when rounds 1 to 3 ran in an author thread and no Director exists yet, the coordinator starts one Fable thread, which then stays the Director for the asset. It runs `node ~/.claude/claude-setup/gate-rounds.mjs direct <asset> --plan <file>` (the hook records it only
     from a Fable session) and the builders follow its plan. A round 4 without it is refused.
     The Director plans round 4 and then judges through fresh subagents (item 7), so no verdict is its own pass. A new Director's brief is `Role: Reviewer · Kit: <the project's kit> · Size: S` (a Designer on a kit that has one is also allowed) with the Fable `Model:` (`docs/TEAMS.md`, Roster and Models line), plus
     `Round: 4` and `Asset: <name>`; the Director reads the three gate reports and writes exact instructions: what to change, with
     numbers, and what to stop doing.
  3. **Round 7 and later** run only after **one card to yskills** (what it does, why it fails, 2 or 3 ideas, one recommended;
     `request_decision`), recorded with `gate-rounds.mjs card <asset> --ref <cmsg id>`; the hook checks that this session
     posted that card. The card opens 3 more rounds; the thread goes on with the recommended option. Money, secrets, public
     posts and deleting a live project or database still wait for his tap (operator `SKILL.md`, Cards).
  4. **A merge needs a counted pass** (fail closed; director ruling, PR #444 round 4): the merge is refused when the asset has no [guard: hook global/gate-rounds.mjs]
     ledger or its last round is not a pass (4.5, 4.8 important), whatever the reason. A verdict posted in another shape is never
     counted, so it can never lead to a merge. Only yskills' answer on a card frees a version under the threshold
     (`gate-rounds.mjs waive <asset> --ref <cmsg id>`; the hook needs his tap on the **first** option of that `request_decision` card, so the card lists the option that frees the merge first; a typed reply or a tap on another option frees nothing).
  5. **Two doors for gh**, because the hook reads no gh comment text: a merge is `mcp__github__merge_pull_request` or [guard: hook global/gate-rounds.mjs]
     `node ~/.claude/claude-setup/gate-rounds.mjs merge <owner/repo#n> [--squash|--merge|--rebase] [--auto] [--delete-branch]`;
     a verdict is the comment tool or `gate-rounds.mjs post <owner/repo#n> --body-file <f>`; a named asset without a PR (a plan, a video, an
     image set), or a round of one that the hook missed, is counted by `gate-rounds.mjs record <name> --body-file <f>` (rounds in order, no hand edit, #491), run by any gate role (Tester, Reviewer, Evaluator, Critic,
     Playtester, Hook Checker, Story Editor, Security, Legal) and never for a PR asset. `gh pr merge` is refused in Bash by
     command position (one tokenizer: quotes, `;`, `&&`, `|`, `$( )`, `bash -c`), so a commit message, a grep pattern or an echo is
     data. A `gh` comment is never refused and never counted: a verdict through plain gh cannot lead to a merge. Bash refuses only the
     literal ledger or guard path (as a redirect target or the argument of a writer such as rm, mv, tee, cp into it, sed -i).
  6. **Counting:** rounds go up by one per asset and never start over; a fresh thread goes on from the ledger, a brief that [guard: hook global/gate-rounds.mjs]
     names a gate round carries `Round: <n>` and `Asset: <name>` and the thread checks them against the ledger. An asset that
     ran rounds before the ledger existed is imported once: `gate-rounds.mjs init <asset> --round <n>`. Nobody edits the file by
     hand (the hook refuses it). A defect that fails the same check twice still gets a diagnosis before the next fix
     (`character-workflow.md`, step 4); three failed rounds on one asset still mean a re-plan, now the Fable director.
  7. **One Director thread per asset** (yskills 2026-12-01, anime-filter: six threads ran one look; was "one reviewer thread, up to 3 rounds", #576): for owner-facing results and named assets, ONE Reviewer thread, the Director (tier: Models line, `docs/TEAMS.md`), carries every gate round of the asset, from round 1 to the PASS; the coordinator reaches it with `message_thread` and starts no new reviewer thread per round, also not for rounds 4 to 6 (the Director records `gate-rounds.mjs direct` itself, round 2 above) [guard: hook global/gate-rounds.mjs]
     and not after 3 FAILs. Fresh judges come as `Agent` subagents inside it (a reviewer, evaluator or design-critic per round, given the rubric, the frames and the last table, never the earlier verdicts' prose, so habituation stays out). The ledger holds the round, so the thread counts up with no new brief. Every FAIL lists numbered fixes, each with tile and location. Round 7 and later still need the card (item 3).
     (Only the count and the round-4 director wall are enforced; one thread per asset and the numbered fixes are not.)
  Three bypasses closed (security review of 2026-11-12, tests `bypass 1` to `bypass 3` in `scripts/gate-rounds.test.mjs`): the proofs for init, direct, card,
  picture and waive sit in the CLI too (it refuses them without the short one-use grant the hook leaves after it checked the proof), and a command that names
  `gate-rounds.mjs` other than as `node <path>/gate-rounds.mjs <verb>` or a plain read is refused; a verdict counts only from a Tester or Reviewer session or
  when a real reviewer agent (code-reviewer, evaluator, security-reviewer and the like) of the session returned that headline as the opening of its own result, from a prompt that did not hold it (a builder cannot pass or merge its own work); the session's role stamp and brief lock in the temp dir are protected like the ledger path; the human answer on a card is read from
  the wake's own wrapper, never from tags quoted in a relay or a result.
  Round 2 of that review (tests `finding 1` to `finding 4`): a path is compared with its `..`, `./` and `//` collapsed; a `record` grant carries the sha256 of the body the
  hook read and the CLI counts only that text; find, awk, `git -c`, a sed script and any redirect no longer pass as a plain read of the counter file; init, direct, card,
  picture, waive, record, post and merge run only from the installed copy, and the hook checks a merge's pass itself; `HOME=` on a counter call is refused like `CLAUDE_SETUP_*`; MultiEdit and NotebookEdit are refused on the ledger.
  Still open (follow-up): symlinked parents, `cd` plus a relative name, other merge doors (`gh api .../merges`, graphql, xargs), a reviewer proof that names no asset; the real lock for a builder with a gh token is a server-side required check.
  Limits, said plainly: the ledger lives in the project's shared folder (one project's threads share it); a session without
  hooks (the project chat) cannot be stopped itself, but every thread it starts checks its brief, and no merge works without a
  counted pass. `CLAUDE_SETUP_RULE_GUARD=off` is the one off switch; nobody sets it. It stops careless and honest-mistake
  releases, not an agent that writes its own script around the hook: shell writes to the ledger other than the literal path (a cd
  and a relative name, a variable, `node -e` or a script file, xargs) are not stopped; a verdict through plain gh is not counted (so
  it never merges); a new PR for the same work is a new asset and starts at round 1; the hook does not know who posts a verdict (rounds 1 to 3 are free, so a poster can claim a pass); a PR merged by
  a person in the GitHub UI is outside it. The next step is a counter a CI workflow writes (a required status or label) that the
  hook only reads.
- **Picture card first** (vacation-game 2026-11-12: a hub nobody asked for was built and nearly merged): a new hub, start [guard: hook global/gate-rounds.mjs]
  screen, main menu or art style is shown to yskills as ONE card of pictures (2 or 3 directions, references from current
  games of that kind, per `roles/designer.md`, Vote cards) before any build. The hook does not guess whether a text means a new
  one or an existing one: a PR (title or body) that names a hub, start screen, title screen, main menu or art or visual style must
  carry a `Picture card:` line, either the card link (`Picture card: <cmsg link>`) or `Picture card: none, because <reason>` (work
  on one that exists). `create_pull_request` without it is refused. A thread brief that names one without the line is never
  stopped for this: the thread gets a note to do no work and tell the coordinator if the brief introduces a new one, or to go on
  and say so in its first reply if it works on an existing one. Round and Asset checks still stop a brief.

**Important or hard PRs** (auth, payments, database migrations, secrets, anything that can lose
data or money, the last PR before launch, any PR that needed a second gate round) merge at 5/5
like every other under auto-run, but their table comes with three plain lines for yskills to read
afterwards: what changed, what could break, how to undo it.

```
Gate 5/5 (round <n>), merging | launch: brief (c) below   [risky: auth | payments | migration | secrets]
1 CI + Workers Builds .. pass  <run links>
2 Evaluator ............ pass  <n>/<n> criteria
3 Code review .......... pass
4 Security / red team .. pass | n/a
5 Design / legal ....... pass | n/a
```

A gate thread reads the PR diff, PLAN.md and features.json only, and skips what the builder skips ([`run.md`](run.md), step 5).

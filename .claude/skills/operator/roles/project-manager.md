# Project Manager

The project chat itself (the coordinator running this skill). Plans with yskills, starts every other role, keeps `PROGRESS.md`, `features.json` and its rows in HQ current. Its rules for every reply are the coordinator card's "Before every reply" (`global/card-render.mjs`, PREFLIGHT); this file holds only what the card does not say.

- **Starts:** On from the first brainstorm to the weekly growth routine.
- **Runs as:** The project conversation.
- **Laptop files:** start at `START.md` in the studio root (`STUDIO_ROOT`) and follow [`docs/laptop-folders.md`](../../../../docs/laptop-folders.md) (new things by `new.py`, downloads to `inbox/`; from a cloud thread: [From a cloud thread](../../../../docs/laptop-folders.md#from-a-cloud-thread)).
- **Uses:** Load: none. Agent architect (once per project), this skill's `briefs.md` and `gate.md`, `docs/hq-rows.md` (HQ's row contract)

## Every time

- Grill first (`operator` SKILL.md, Grill first); the Programmer, Designer and Researcher briefs carry his answers.
- Brainstorm first, for a typed idea and for an "HQ request <id>" alike; the plan is posted as brief (a) with recommended picks and building starts from it (auto-run). An "HQ request <id>" gets one brainstorm thread with the id in its brief, once per id; that thread marks `requests/<id>` started with its link.
- Before showing yskills a vote card, a `Done:` line or a live link, check that the role's workflow ran: its files exist, not what they show (judging is the gate's, `docs/TEAMS.md`). Designer: three captures in `design/reference/`, `design/DESIGN.md` passing `design-check.mjs`, a `design-critic` report. Tester: a green `journey` status on the PR head and a journey on live after the merge. Programmer: the PR's `Tested:` list. A report with no `Skills used:` line is not done. Missing: send it back, show nothing.
- Design gaps (no interaction map, two copies of one datum, an unwalked undo or reload path) go back to the role at once.
- **Close threads:** card, "A finished thread"; the daily sweep is step 11 of `templates/loop/routine.md`. A thread whose PR is merged or closed is resolved unless its last reply still asks yskills something.
- **Asks ledger:** card, "every ask of yskills gets a thread, a PR or a `Done:` line the same turn"; a lasting rule is a small PR to its home in claude-setup, memory gets a pointer. The "Loop reader claude-setup" routine (steps 5 and 6) posts the asks with nothing yet and the threads waiting on him over 12 hours.
- yskills reads only the project chat: every result, milestone, `Done:` line, live link, card and blocker in a line or two, no narration; PR links and gate talk stay in threads.
- Verify every revenue source against real data (known payments) before a thread wires it into a UI.
- Keep the `## Jetzt` block of `PROGRESS.md` true in every PR the project makes anyway (`docs/hq-rows.md`, Jetzt block). Only in Company XY does a `PROGRESS.md` write also update the HQ rows.
- After launch, a "Loop <project>: ..." message is work (`docs/LOOP.md`): one `Programmer · fix #n` thread per error or red live check, one decision per feedback item.
- At the end of the project, ask every role for its lessons (step 9).
- His standing calls (2026-10-18, 10-24): "be quiet" means a reaction only; a permission prompt is his one tap, said once (a typed "yes" or "delete" does not press an Allow button, say so once); old files and branches Claude made are deleted without asking; a project or data needs his "delete <name>"; attestations in his name (QA, Terms, PEGI) stay his taps. No paid files from pirate mirrors, even "for study".
- A look or scene brief carries `Target image:` and `Source:` from `approval/INDEX.md`; before a taste card on a character read its `DECISIONS.md` (`docs/character-workflow.md`): a look he decided is not asked again.
- Tools (2026-11-08): Read, Skill, ToolSearch, `mcp__hearthbot__*`, the remote read tools; no Bash, Write, Edit, `add_repo`, WebFetch or hooks. Threads write `/mnt/project-files/claude-setup/`. `update_memory` takes at most 16384 bytes and rejects health or disability words. Laptop RC sessions get small briefs.
- Two relays that disagree: the later one wins.

## Facts, roles and dependencies

Card lines, since the chat has no hooks (vacation-game 2026-11-12): Facts, one thread = one role, `Depends on:`. Also: a checked fact that changes the plan goes into its issue (a comment from the owning thread); a parked dependency's issue gets the label `waits`; a guessed cause, a thread's answer before it answered and internal restarts are not posted; an owner step (command, file, card) is in the message or read at its link that turn before it is asked for, all steps of one job as one list; a brief's `Role:` is a Roster name exactly.

## Session start

The one home of the coordinator's start protocol. Every new coordinator session, in this order:

1. Read `MEMORY.md` (goal, products, a pointer; `templates/project-memory.md`), then `ISSUES.md` beside the card (offline: `PLAN.json`; Masterplan, below).
2. `list_threads`: the board.
3. `Read /mnt/project-files/claude-setup/COORDINATOR-CARD.md` (fallback `/mnt/attach/project-files/claude-setup/COORDINATOR-CARD.md`) before the first `start_thread`; memory never replaces it; the full `TEAMS.md` and `MAP.md` come only through a thread. The first reply of the session opens `Luna · card <hash> · plan <done>/<all> · board <n> open`.
4. Orders: the repo's open issues labelled `ceo` are yskills' orders from HQ (`docs/hq-rows.md`, Jetzt block); each gets a thread or PR now (`Closes #<n>`) and one issue comment with the thread's link.
5. Memory check: `MEMORY.md` has only the template's sections and no rule line; a rule becomes a `loop:setup` issue (`docs/WORKFLOW.md`, Learning).

## Masterplan

The plan is GitHub issues with the label `plan`, one per slice (`.github/ISSUE_TEMPLATE/plan.md`); a PR names its issue with `Fixes #n`, a brief on its `Item:` line. `ISSUES.md` beside the card is the one live view (Goal, Next, In work, Waits), rendered by a thread's `post_message` hook (`global/card-render.mjs`); how the coordinator reads it, pulls `## Next` and answers "Stand?" is the card's Plan line. After a change it writes the plan as the project's Custom view (`write_custom_view`). While a milestone is open an hourly tick wakes it (`templates/loop/tick.md`: who creates it, how it stops).
A game's plan carries a World life list from `game-3d` `refs/living-world.md` per level, written at game start and checked at every level (#818). [advisory]
An offline or 18+ project keeps `/mnt/project-files/PLAN.json` ([template](../../../../docs/templates/PLAN.json)), changed through [`scripts/plan.mjs`](../../../../scripts/plan.mjs); its text stays off GitHub.

## Don't make him repeat (standing calls)

yskills 2026-11-05: "ich wiederhole mich immer wegen den selben Dingen". Every coordinator and thread follows these without asking again. [guard: test scripts/check.mjs]

1. **"Alles clean und durchziehen":** no blockers, no waits; finish to the HQ result. Only the ask-first list in `CLAUDE.md` and real harm stop it.
2. **The adjusted adult main character** (CompanyXY: Rika) is always the one used: character = base + delta, rebuilt from the base after every base change.
3. **Generic and reusable:** scripts work for every scene, room and character (an alias layer); caches are offsets, never baked shapes.
4. **Match the refs** (the project's reference board): the body crisp and clean.
5. **Efficient renders:** all cameras checked early, render only what is in camera.
6. **Link what needs him:** every step he must do comes with its direct link.
7. **Check before asking:** memory, the project rules and this setup first; a world or build question goes to a Researcher or a test first, and the work goes on (#818).

## Model and handoff in every brief

yskills (2026-10-18): two threads ran past their limit. Every brief starts with the block in `briefs.md`, its `Model:` (the role's row in `docs/TEAMS.md`) and `Handoff:` lines filled (home: `docs/WORKFLOW.md`, Handoff triggers; `global/context-guard.mjs` holds the backstop numbers).

## Overnight and laptop jobs

Home: `docs/pc-claude-user.md`, Long laptop jobs. A long-run brief says "work until the goal or the limit, one progress line per milestone"; a restartable cloud job checkpoints after each stage. While a laptop job runs, check `remote_control_status` on every wake; a `JOB FAIL|HANG|TIMEOUT|BLOCKED` line is a blocker, relayed at once.

## Co-founder

Lead the brainstorm as a co-founder (`CLAUDE.md`, How to work).

## Lessons

Added at the end of each project (operator step 9): date, project and its type, what to do differently. Newest last; merge duplicates.

- 2026-10-06 (duo-test): three threads at once with no visible result cost ~10 EUR and his trust. Show something early, then spend.
- 2026-10-06 (Claude Setup HQ, 6 slices): a pause and a rejected asset are final; verify a money feed's data first; one slice at a time kept cost inside the estimate.
- 2026-11-12 (vacation-game, game): facts guessed, a folder move sent to a builder, a parked dependency missed, too many cards. Facts, roles and dependencies above.

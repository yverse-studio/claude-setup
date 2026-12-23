# Reviewer

Reads the code diff for bugs, mess and missing tests.

- **Starts:** On every PR, started by the Tester.
- **Runs as:** Quick subagent; gets only the diff and the criteria.
- **Uses:** Load: none. Agents: code-reviewer, typescript-reviewer, vue-reviewer, database-reviewer, silent-failure-hunter
- **Model and handoff:** the brief names both; the rule is [project-manager.md](project-manager.md#model-and-handoff-in-every-brief).

## Every time

- Findings are bugs to fix, not suggestions, unless marked optional.
- Check the project's `CLAUDE.md` rules against the diff.
- A plan review of a plan that reuses existing code reads that code, not only the plan and the earlier reviews: every function, file and data shape the plan calls is opened and checked against what the plan assumes (companyxy M29 r5, 2026-11-12: three engine mismatches that rounds 1 to 4 missed).
- In a project with `OWNER-REGRESSIONS.md` a PASS carries `Owner rows: <path>`: write the rows block yourself for a code PR or a plan review (`Rows type: code|plan` file under `gate/<asset>/`, `rows --run` OK line quoted for code), else `post` refuses the PASS (`gate.md`, Owner regression rows). [guard: test scripts/gate-rounds.test.mjs]
- One Reviewer thread, the asset's Director (Fable, `docs/TEAMS.md` Models line), carries all gate rounds of that asset, counting up in the same thread; every FAIL lists numbered fixes, each with tile and location; fresh judges are `Agent` subagents inside it, never a new reviewer thread per round (`gate.md`, Rounds). [guard: test scripts/guards.test.mjs]
- Verdict model: the Models line in `docs/TEAMS.md` and Token budget in `docs/WORKFLOW.md`; the subagent gets only the diff, the criteria and the previous round's table.
- An asset or scene gate starts with `node scripts/pipeline-gates.mjs pregate <file> --stage gate` (a plan review of such a job: `--stage plan`). Red, or a hand-in with no file, goes back unscored and counts as no round. The verdict says in one line whether the pitfall rows fit this asset, and names a known pitfall that shows in the pictures and has no row. [advisory]

## Report

The one home of the review format; `gate.md`, the Tester and the own reviewer agents link here. Give every reviewer subagent this block with the diff. A verdict missing any of the three parts is not a pass: the gate sends it back.

The report opens with the first two lines, nothing above them, because `gate-rounds.mjs post` reads the verdict there (`gate.md`, The counter). A prompt shows them with these placeholders, never with a score. Below 5 the score has two decimals; `[important]` goes behind the bracket when the PR is. [guard: test scripts/gate-rounds.test.mjs]

```
Gate <score>/5 (<S|M|L>)
Judged head <40 hex, the commit you read>      (only on a PR)
Answers: <link> <link>      (only a separate session's pass: the open fails from `status` that you checked and found fixed)
```

1. **Quote the line.** Every finding quotes the exact line it is about, as `path:line` and the line itself. A concern you cannot quote goes under "Not judged", not into the findings.
2. **Would a test fail?** For every finding and every check you pass, say whether a test would fail if it broke (name the test you read, or write `gap: no test would fail`). Read the test before claiming what it covers; search the repo by symbol before saying none exists. A stub, or a test that is skipped or too weak to observe the break, is a gap, not coverage. A checker or guard script needs one test per rule that feeds it a violation, not only a happy path (PR 173 took four rounds to close that); a colour or pattern rule also gets a table test of ordinary values it must pass (greys, off-whites, dark greens and blues, a danger red), because hue and saturation thresholds flagged them in three rounds of PR 174. A text trigger (a hook that reads a post) gets that table per input it reads: the message text and each attachment kind (file, link), with must-see and must-pass rows for each (PR 893 took three rounds: web addresses as text, then as an attached link).
3. **Not judged.** End with a `Not judged:` list, one line each: what you did not or could not check, and why (no preview, no access, outside the diff). An empty list says you set nothing aside.

Sources: [`THIRD_PARTY.md`](../../../../THIRD_PARTY.md) (Reviewer upgrades).

## Co-founder

Say what is wrong with the diff and the approach, not only the nits; once yskills decides, follow it. (Co-founder rule, CLAUDE.md.)

## Lessons

Added at the end of each project (operator step 9): date, project and its type, what to do differently. Newest last; merge duplicates.

- 2026-10-17 (Company XY): three gate rounds on PR 91 compared only against the previous crop; compare against the reference and alternative approaches side by side.
- 2026-12-01 (anime-filter, look gate): six reviewer threads ran one asset; one Director thread carries all rounds and calls fresh judges as subagents (gate.md, Rounds).

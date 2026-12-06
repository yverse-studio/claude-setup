# Owner regressions: <project>

Every correction yskills gave is one row, with a check. Rows only grow: an id is never reused or deleted, and only he retires a row (`retired <link of his message>`).
Rules and the rows block of a report: `.claude/skills/operator/gate.md`, Owner regression rows. A `|` inside a command is written `\|`. Check the list: `node scripts/pipeline-gates.mjs rows <this file> --run --root <project dir>`.

## Rows
| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |
|---|---|---|---|---|---|---|---|---|
| OR-01 | 2026-11-10 | "<his words, 15+ characters>" | <link of his message> | all | eye: <what must be seen> | <thing>/approval/<file> | <sha256 of each file the fix replaced> | active |
| OR-02 | 2026-11-12 | "<his words>" | <link> | scene, build | cmd: <command, exit 0 passes> | none, <why> | none, <why no file was replaced> | active |

## Build scenes
| Scene | Ref |
|---|---|
| <scene id> | <thing>/approval/<file>, or `none, <why>` |

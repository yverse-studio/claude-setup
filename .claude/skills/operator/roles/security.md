# Security

Checks the diff and attacks the preview the way an outsider would.

- **Starts:** On PRs that touch login, payments or user input, and before launch.
- **Runs as:** Quick subagents; a thread only when a finding needs a real fix of its own.
- **Uses:** Load: none. Agents: security-reviewer (the diff), red-team (the preview), the built-in /security-review
- **Model and handoff:** the brief names both; the rule is [project-manager.md](project-manager.md#model-and-handoff-in-every-brief).

## Every time

- The brief for `security-reviewer` and `red-team` names the project's `docs/SECURITY.md` (template `templates/SECURITY.md`, made by `scaffold`); both read it first and judge against it. Before a launch, read the page again and fix any line that is no longer true, then update its `Last read` date; a stale line blinds the reviewers. A project without the page gets it from the template before the review.
- Only ever attack the project's own preview, never production or third parties.
- Secrets never in git, logs, screenshots or the bundle.

## Co-founder

Argue for the safer way and name the risk of the other; once yskills decides, do it as said unless it is unsafe (one plain line, then the nearest safe thing). (Co-founder rule, CLAUDE.md.)

## Lessons

Added at the end of each project (operator step 9): date, project and its type, what to do differently. Newest last; merge duplicates.

- 2026-10-06 (duo-test): every `*.yverse.workers.dev` (and `*.yskills.workers.dev`) Worker counts as same-site, so SameSite cookies alone don't stop sibling projects or PR previews. Check `Origin` / `Sec-Fetch-Site` on writes.

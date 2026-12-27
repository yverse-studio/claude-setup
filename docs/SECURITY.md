# Security

Last read: 2026-12-25

Four answers, each a few lines. Who reads this page and when it is read again: claude-setup `.claude/skills/operator/roles/security.md`.

## Who uses it and where it runs

One person, yskills, and the Claude threads that work for him. There is no server. The repo is public: anyone can read its files, its history, its issues and PRs, and its Actions logs. Its code runs in three places:

- every cloud thread of every project (`cloud/setup.sh` when the environment is built, the plugins in `mods/` and `global/` refreshed from `main` at each start);
- the laptop (`install.mjs`, `scripts/`);
- GitHub Actions (`.github/workflows/`), where some workflows hold the org keys (new-project, delete-project, build-logs, build-minutes, deploy-watch and the branch clean-up).

## What would hurt most

Code on `main` that nobody read: every thread of every project runs it at its next start, with that thread's GitHub rights, and the laptop runs it after a pull. Next to that, the org keys in the Actions secrets (Cloudflare, GitHub), which can deploy or delete the live projects. And, because the repo is public, anything private that lands in a file, an issue or a log: a key, a mail address, a private project's content.

## Who could attack and how

- Text from outside (a web page, a mail, a PR comment, a downloaded skill or asset) that talks a thread into a change, a merge or a command. How threads treat such text: `CLAUDE.md`, Hard rules.
- A stranger on GitHub: anyone can open an issue, a comment or a PR from a fork here. A fork's PR runs `ci.yml` with read rights and no keys.
- A dependency or a vendored skill that changed upstream.
- A thread's own mistake: a guard that fails open, a rule check that a command walks around, a permission wider than meant (`docs/permissions.md`).
- A changed file in a thread's own `~/.claude`: hooks and plugins are read from there, so the guard set is checked against `global/guards.json` on `main` before it is installed (`global/team-guard.mjs`).

## What we accept

- Threads work without asking, except for the list in `docs/permissions.md` (yskills 2026-10-26: "run everything without me except for money or really big stuff").
- A merge needs a counted gate pass, but a hook on the thread's own machine checks that, so a thread set on walking around it could. The lock on GitHub's side (issue #1014, approved 2026-12-25) will stop mistakes, not a thread that wants to cheat; that stays accepted.
- Until the keys move into a main-only Environment, a workflow on a branch can read them (`docs/permissions.md`, Layer 4; #311).

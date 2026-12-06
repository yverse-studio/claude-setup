## Two routes to Cloudflare, and what the deploy tests taught

Decided 2026-10-11. Read this before touching anything Cloudflare; a thread that is unsure
starts here, not with yskills.

**Route 1, cloud threads: the claude-setup workflows.** `new-project` (also the existing-repo
path), `delete-project`, `build-logs`, run with the Actions token. The Actions token has Workers
Scripts, D1, Builds Configuration and Account Settings, and nothing else: no KV, no token
management. `branch-cleanup.yml` also holds a key (`PROJECTS_GITHUB_TOKEN`, the org GitHub
token, not a Cloudflare one). These and kleingarten's Roblox publish are the only workflows
allowed to hold keys. Cloud threads never run wrangler (the proxy breaks asset uploads and there is no [advisory]
safe login) and never ask yskills for `wrangler login`, a token edit or a dashboard click. [advisory]

**Route 2, everything that token cannot do:** KV namespaces, a dashboard-only setting, token or
secret changes in Cloudflare, any wrangler command. Start a Remote Control session on the
laptop (`docs/pc-claude-user.md`) as the Windows user `Claude`, who is signed in to Claude's own
Cloudflare account (OAuth in Claude's Chrome, Cloudflare plugin or wrangler). Only a step that
needs yskills' own hands (money, domain, an owner setting) goes to yskills, as a hands step.

Lessons from the deploy tests (10-08, runs 1 to 9) and the move to Claude's account (10-11):

- A static Nuxt site needs `nitro.preset: 'static'`: Workers Builds sets `WORKERS_CI` (SKILL.md, Per project).
- "This project is disconnected from your Git account" (8000008): first check that `repo_id` and
  `owner_id` are GitHub's numeric ids, names in their place get the same answer (run 41 failed on
  that alone, run 42 with the ids connected a same-day repo with no click; a mono-repo was planned on
  the wrong reading). Only with numeric ids and still 8000008: GitHub org > Settings > Installations > Cloudflare Workers and Pages >
  Configure > Repository access: switch to "Only select repositories", back to "All repositories",
  Save; then run the workflow again.
- Judge a build by `build_outcome`, not `status` ("stopped" is not a failure).
- Read the real API answer, never the schema. Check a PR is still open before pushing to it.
  Never merge on red. [advisory]
- Moving an app to the new account: the first build fails on the old resource ids on purpose.
  Then a small PR puts the new D1 and KV ids and a `previews` block in `wrangler.jsonc`.
- A committed lockfile with merge-conflict markers breaks `npm ci` on Workers Builds:
  regenerate it, never hand-edit. [advisory]
- `projects/<name>.json` goes in first, through a size-S gate; delete and later runs need it.
- Old copies in yskills' own Cloudflare stay until yskills says "delete <name>".
- A lockfile written by npm 11 needs `npx -y npm@11.17.0 ci` in the cloud container (MyPage, 2026-10-04); a default-branch name other than `main` (MyPage's was `origin`) breaks every doc that says main.

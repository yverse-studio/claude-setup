### Preview journey and preview login

Incident 2026-10-26 (social): the gates judged UI PRs on local tests, because the preview was broken
and sat behind the owner's passkey, so nobody clicked the real app.

- **Journey script:** every site, app or game needs `npm run journey` (the new-project template scaffolds a day-zero one; an older project adds it or its UI PRs fail the journey): Playwright against `BASE_URL`
  with the device named in `JOURNEY_DEVICE` (`devices[...]`, touch on), walking the main journeys
  end to end, the destructive-action list (`operator/roles/programmer.md`) included. Results go to
  `test-results/`. No script means `journey.yml` fails, and a UI PR cannot pass (`gate.md`, UI PRs).
- **Run:** the project's own `.github/workflows/journey.yml` (template, with `scripts/journey-gate.mjs`) runs by itself on
  every PR: `pull_request_target`, so the file comes from the default branch and a PR cannot edit it, with the
  built-in `GITHUB_TOKEN` (`pull-requests: read, statuses: write, checks: read`): no key, nothing to dispatch or rotate.
  A project that predates it gets the two files in a PR (they must be on the default branch before they run).
  It posts `n/a` for a PR that changes only docs, tests or `.github/` files; otherwise it
  waits up to 20 minutes for the PR's preview to serve the head (the URL from the branch alias, refused
  if the Workers Builds check names another), checks out the default branch (not the PR), runs
  the specs from it in a job with read-only rights, and posts the `journey` status from a
  fresh job. The template CI has no status permission, but a PR workflow could post one with the same
  token, so the gate runs `journey.mjs verify`: creator `github-actions[bot]`, linked run of `journey.yml`
  from `pull_request_target` in the same repo.
- **Preview login (standard test environment, yskills 2026-10-26: he never does a step, and no secret exists at all):** a journey
  behind a login signs in with a seeded test owner that exists only in the preview database. `journey.yml`'s `run` job
  (default branch's specs, no PR code, `id-token: write`) asks GitHub for an OIDC token whose audience is the preview's host
  (`scripts/journey-login.mjs`) and sends it as `POST /api/test-login` with `Authorization: Bearer <jwt>`. The Worker
  (`src/preview-login.js`) answers only on a preview host (`<alias>-<name>.<sub>.workers.dev`; the live host
  `<name>.<sub>.workers.dev` and custom domains get nothing) and only when the token is signed by GitHub's keys (JWKS,
  cached), has `iss` GitHub, `aud` = that host, a live `exp`, and claims `repository` = this repo, `job_workflow_ref` =
  `<repo>/.github/workflows/journey.yml@refs/heads/<default>`, `ref` the default branch, `event_name` `pull_request_target`,
  GitHub-hosted runner. Then it resets the preview's test data to the seed and signs in as the test owner (`seed` and
  `signIn` are the project's callbacks; the day-zero ones are in the template, a project with a login replaces both). Nothing
  is stored in GitHub or Cloudflare, so there is nothing to set, rotate or leak, and every project and branch preview has it
  from its first deploy; `new-project` needs no key for it. A workflow on another branch, a fork or a push cannot mint a
  token with those claims. Accepted: PR code in a preview sees a token valid for minutes and only for its own host, so the
  worst case is someone resetting that preview's test data (separate D1, `wrangler.jsonc` test), never live. Never enable
  Playwright tracing in the specs (a trace stores the Authorization header). Claude cannot mint the token outside
  `journey.yml`: to test a login by hand, push the PR and read the journey run. [advisory]
- **Builds run one at a time** on Workers Builds: every `claude/*` push queues in front of `main`'s
  deploy. Push once per finished round, at most three branches building at once; a stuck build is
  cancelled with `build-logs` (`cancel`). A branch push the webhook missed (no build in the list for
  that branch, no check run on the PR) is started with `build-logs` (`branch`, never the production branch; the tip is built) only where one
  trigger builds all previews (yland); it waits up to 4 minutes and prints the log tail with the preview URL. The input is refused for vacation-game,
  anime-filter and tellmey, where each branch has its own Preview: there the next due push builds, and with none due the coordinator decides.
  `deploy-watch.yml` catches what still slips. [advisory]
- **Build minutes** (3,000 free a month, all projects together): `build-minutes.yml` adds them up every 6 hours and opens a `build-minutes: ...`
  issue in claude-setup from half on; run it by hand to read the minutes per project. How to save them: `operator/roles/programmer.md`, Batch pushes. [advisory]
- **Changing `build` in `projects/<name>.json`** (anime-filter, 2026-12-01): rerun `new-project` (token_free) so the
  production, preview and main settings follow. A branch pushed *before* the change keeps its own trigger with the old command
  (Cloudflare copies the command into a trigger per branch; new branches get the current one). For each such branch
  read the build id from its PR check (`gh api repos/<org>/<repo>/commits/<sha>/check-runs`, last segment of the Workers
  Builds link) and dispatch `build-logs` with `build_id` and `fix_trigger` true; it sets that branch's trigger to the registered
  command (never a production trigger) and prints the trigger it ran under. A red branch build that shows an old
  `Executing user build command` is this case. [advisory]

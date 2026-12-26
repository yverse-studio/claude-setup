# __NAME__

A three.js game made by claude-setup's `new-project` workflow (`"kind": "game"`). The starter is a
30-second coin dash: replace `src/rules.ts` (rules, tested) and `src/main.ts` (scene, input) with
the real game; the deploy wiring stays as it is.

- Before the first build: 3 to 6 captures of the genre's top games on the portal into `design/reference/`, `DESIGN.md` written from them (`operator/roles/designer.md`, Art direction first in claude-setup; `ui-review` `design-check.mjs` must pass).
- `npm install`, `npm run dev` (Vite), `npm run verify` (what CI and Workers Builds run)
- Live: `https://__NAME__.<account>.workers.dev`, every other branch a Worker Preview
- Play and screenshot it in a browser: `game-3d` skill in claude-setup (section 4)
- New game: fill `test/game.mjs` (bot `decide`, `min`, `spots`) and `src/hooks.ts`; `scripts/play.mjs` and
  `scripts/shots.mjs` read nothing else. `npm run play` / `npm run shots` build first, then play or
  screenshot at 390 and 1440 (`-- [url] [--out dir]`).
- Phone boot for the gate: `npm run phone -- [url] [--streaming "<plan>"]` boots `devices['iPhone 13']`, prints WebGL, first frame, console errors, fps over 10 s of walking and first-load MB, and exits 1 on a problem (`scripts/phone-verdict.mjs`: first load over 20 MB without a streaming plan, fps under 20). The first-frame read lives in `scripts/phone-frame.mjs`; `test/browser/phone-frame.fixtures.mjs` (outside the `test/*.test.mjs` glob, a game has no Chromium in its check) runs it on blank and drawn WebGL canvases across wrapper layouts in real Chromium (CI installs playwright-core and Chromium for it).
- People for the World life row: `npm run people -- [url] --query "..."` writes `people.jpg` (one row per person, his faults above) and `people.json`, exit 1 on a fault, 2 when it could not look. `test/browser/people.fixtures.mjs` plants each fault in a small street in real Chromium.
- Critic loop for a moving slice, before the gate: `npm run critic -- round --spot <name> --ref <real clip>` runs the people check first, puts the spot beside the reference and writes the brief for a fresh critic; `note --worst "..." --fixed "..."` after it, at most 8 rounds, none of them a gate round (`game-3d/refs/critic-loop.md`).
- A page opened with `?paused=1` paints only inside `advanceTime()`, and CSS fades run on the real clock:
  take a shot only after `settle(page)` in `scripts/lib.mjs` (paint once, wait 700 ms).
- `build` writes `src/commit.js` only on Workers Builds, so a local build or `npm run verify` never dirties the tree.
- Update a branch with `git merge --ff-only origin/<branch>`: `git reset --hard` is refused by the safety check.

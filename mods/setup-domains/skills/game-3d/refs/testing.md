## 4. Testing in cloud threads

- **Unit**: Vitest on the rules, no renderer.
- **Screenshots**: in a new game `npm run shots -- [url] [--out dir]` (`scripts/shots.mjs`) builds, then
  runs the installed Chromium (`/opt/pw-browsers/chromium`) with `--use-angle=swiftshader
  --enable-unsafe-swiftshader --ignore-gpu-blocklist` and a fixed seed, and captures every spot of
  `test/game.mjs` (`spots`: the bot plays `steps` decisions first) at 390 and 1440 px. An older game
  copies `templates/shots.mjs` (camera spots by `?spot=`). New shots go through `design-critic`; the PR shows them.
  A page opened with `?paused=1` paints only inside `advanceTime()` and CSS fades run on the real
  clock: paint once with `advanceTime(16)` and wait about 700 ms before every screenshot (`settle()` in `scripts/lib.mjs`).
- **Play it, not just look at it**: a game exposes three hooks (`src/hooks.ts` in the starter):
  `window.render_game_to_text()` (the visible state as JSON: mode, score, time, positions),
  `window.advanceTime(ms)` (play that much game time at once; open the page with `?paused=1` so it
  is the only clock) and `window.__playInput(x, z)` (hold a direction). `test/game.mjs` is the one file
  a new game fills in (`decide` from the text, `min`, `stepMs`, `spots`); `npm run play -- [url] [--out dir]`
  (`scripts/play.mjs` + `scripts/lib.mjs`, copy all three into an older game; the url comes first; a Worker Preview or the live url plays as is, no url builds and serves `dist/`) plays a whole round,
  keeps three screenshots and fails on a page error, a round that never ends or a score under
  `min`. Rewrite `game.mjs` together with `rules.ts`: `min` is about 60 % of what the bot scores; a bot that dies is fine, one that cannot move is not. Run it on the Worker Preview before every gate; add each new state a bot needs to the text.
  `npm run phone -- [url] [--streaming "<plan>"]` (`scripts/phone.mjs`) is the gate's phone line as a command: boots `devices['iPhone 13']`, prints WebGL, first frame, console errors, fps over 10 s of walking and first-load MB, exit 1 on a first load over 20 MB without a streaming plan or fps under 20 (an older game copies `phone.mjs`, `phone-verdict.mjs`, `phone-frame.mjs` and `lib.mjs`).
  `npm run people -- [url] --query "chapter=x&spot=y"` (`scripts/people-check.mjs`) films the people of a built page from the side and fails on feet in the ground, a speaker who looks away, a sliding or stiff-legged walk, a body through a wall and a crowd of statues. It reads the drawn scene through `__THREE_DEVTOOLS__`, so it also works on a minified live url and a page in an iframe; `talkers(state)` in `test/game.mjs` says who speaks. Limits: `scripts/people-verdict.mjs` [judgement].
  A slice that moves (figure, walk, idle, crowd, camera) also runs the critic loop before its PR asks for the gate: [`refs/critic-loop.md`](critic-loop.md), `npm run critic`.
  QA after every slice, not at the end (idea from OpusGameLabs/game-creator, written in our words).
  `play` and `shots` build first when they have no url; a Preview or live url is shown as deployed.
- **Perf budget per scene** (`tests/perf`, reads `renderer.info` after one frame): under 300
  draw calls (mobile about 150, a guess), under 500 000 triangles, textures at most 2048 px; asset budgets are split by target (next bullet).
  SwiftShader cannot measure frame rate: yskills' PC runs the perf scene once per milestone and
  the number goes into PROGRESS.md.
- **Asset budgets by target** (CrazyGames technical docs, via the 5a table; the Steam number is our own guess): **browser first load about 20 MB** (CrazyGames allows 50 MB, 20 MB for the mobile homepage; a free demo is the same build), stream chapter 2 and splats after first play; total browser build at most 250 MB and 1500 files. **Steam build**: assets under 150 MB are a comfortable default, Electron adds about 250 MB on top and Steam uploads only changed chunks. Splats: about 500k per scene, SPZ only (third-party figure, unchecked). The 20 MB first-load check of the web build is `npm run phone` (`scripts/phone.mjs`, section 4).
- **Per-asset defaults** for low-poly web games (low-poly-and-sources, 2026-10-24; common practice, no primary source): mobile character 3 to 10k triangles, mobile prop 300 to 1,500, PC character 20 to 80k, Polycount's mobile figure about 1 to 3k with 512 px maps; shaders and overdraw hurt mobile more than triangles. Our proposed defaults: character 3 to 8k, prop 100 to 1,500, scene under 150k visible triangles on web, 1 material per object, 512 to 1024 px textures. The scene numbers above (500k) are the test ceiling; `starter/figures.md` (full figure at most 100k) and `refs/.../profiling-and-budgets.md` (30 to 80k / 5 to 20k) are other contexts.
- **Slow or too big** (which technique first, measure after each step): [`refs/speed-and-size.md`](speed-and-size.md) (reel check 2026-12-26).
- **LOD** is usually not worth it for stylised web games under about 5k triangles per object; instancing and culling matter more [U]. Godot has visibility-range LOD (low-poly-and-sources, 2026-10-24).
- **Greybox before art** (a level's metrics card, `?look=grey` from the layout's blocks, bot walk and sightline checks, blind plays, the greybox gate, footprints kept by the art pass): [`refs/greybox.md`](greybox.md) (vacation-game, 2026-11-24).
- **A map of a real place** (country outline + real elevation as terraced diorama, stations at real coordinates, travel animation): [`refs/real-map-overworld.md`](real-map-overworld.md) (vacation-game, 2026-11-12).
- **Realistic figures and crowds** (SFW game base, LOD chain 10k/5k/2k/700, three-tier crowds with instanced skinning): [`refs/crowds-and-lod.md`](crowds-and-lod.md) (vacation-game research, 2026-11-10).
- **Instance or merge**: merged geometry loses per-object frustum culling, so merge only parts smaller than the viewport. Rule of thumb: instance 100+ identical objects, merge static non-identical parts (low-poly-and-sources, 2026-10-24).
- **Electron smoke**: CI runs the packaged app under `xvfb-run`, waits for the first frame and
  quits; Steam calls are stubbed outside Steam (`platform/web.ts`).
- **Gate preview**: the web build deploys to a Worker Preview like every project, so the
  evaluator plays the branch in a browser.
- **Local test server** must send `charset=utf-8`: Python's `http.server` alone garbles "Büro" and a click on it fails (set `extensions_map` for .html and .js and '' as octet-stream); copy the page files, never symlink (hq-characters HANDOFF, 2026-10-07).

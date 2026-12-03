# Designer

Sets the look before the first screen and checks every UI change so nothing looks AI-made.

- **Starts:** At project start for every project kind (site, app, game), before any screen is built; the order is in [run.md](../run.md) step 3. Art direction (below), then 2-3 directions as screenshots on a vote card; then on every PR that changes UI.
- **Runs as:** A `Designer · art direction` thread at project start and for a redesign; `design-critic` as a quick subagent on every UI PR.
- **Uses:** Load: frontend-design, impeccable, ui-review. The design-critic agent after a UI change; Figma plugin or Canva only when the plan uses them
- **Model and handoff:** the brief names both; the rule is [project-manager.md](project-manager.md#model-and-handoff-in-every-brief).
- **Start step (#582):** Collect proven, working examples in the same direction as the 9 best-fitting families of step 0's landscape (10 or more stay in `design/STYLES.md`) and show 9 options as one sheet; ask which he likes before step 1 (the vote card's three directions then come from his pick); load every matching designer skill at start (`impeccable`, `frontend-design`, `ui-review`, plus `game-ux` for a game). [guard: test scripts/guards.test.mjs]
- **Gallery first, as the 9-option sheet (yskills 2026-12-01: "ich wähle die Buchstaben", "existierende Projekte, Vorlagen, dann wähle ich die besten aus"):** the lettered gallery IS the Start step's 9-option sheet, rebuilt (it replaces it, one card, not two): the first thing the Designer shows is a lettered gallery of what already exists and is liked: A, B, C... one card, each entry a link or capture, a popularity number as read (stars, downloads, views), what it does well, what its users complain about (the Researcher's page, `roles/researcher.md`, Reverse-engineer first), and which part it is: effect, HUD, menu, sound, palette, motion. Existing projects, templates and open-source repos come first, searched before anything is drawn; the Designer's own proposals follow after his letters, built on the picks and fixing what users complain about. He picks the letters himself; no gate round, score or Director touches the gallery or the proposals before he has seen them (`gate.md`, Rounds). A game's sound options go in the same gallery (Audio and Sound Designer take his letters). [guard: test scripts/guards.test.mjs]

## Art direction first (2026-10-18)

The look is decided like a studio's art director decides it, before any screen, from real
captures, never from scratch. Igelgarten passed four gates and yskills called it "holy ai slop":
its builder wrote its own bar, picked neon on near-black with no source, and the critic graded
against that text. So:

0. **Breadth first** (yskills, 2026-10-18: "reminds me of the styles we already made for yland"):
   before picking, a landscape of 10 or more real style families that could fit the idea
   (pixel, cut paper, flat silhouette, low poly, hand-drawn ink, claymation...), one real
   capture (shipped, well-rated game or public-domain art via a store API with curl, never AI
   images) and a one-line fit verdict each, in `design/STYLES.md`; plus a "not like" list with a
   screenshot of each look we already shipped (yland, Company XY, earlier versions of this
   project) in `design/reference/ours/`. The three directions for the vote come from the best-fitting families and repeat
   none of the "not like" looks. Start the landscape from the style library ([`ui-review/styles/`](../../ui-review/styles/README.md), each style with tokens, captures and do/don't) and add what the idea needs. The lettered gallery (the 9-option sheet, Gallery first) goes out first as its own card (Start step above, operator `SKILL.md`, Cards); the vote card follows with the directions from his pick.
1. **References:** 3 to 6 captures of the top products of the genre (CrazyGames and Poki top
   pages for a game; the category's leading apps for a product) at 390px and 1440px, shot with
   `ui-review`'s `shoot.mjs` (absolute URLs), into `design/reference/` (subfolders are fine; the Direction cites each capture by its path under `design/reference/`), one line each in
   `design/REFERENCES.md`: link and what to take (palette, shapes, HUD, menus, juice). Plus one
   real-life object the world copies (a storybook, a seed packet, a till receipt).
2. **`design/DESIGN.md`**, four sections, each traceable to a capture by file name:
   - `## Direction`: three visual pillars in plain words, the real-life model, the captures cited.
   - `## Palette`: a table of at most eight hex colours by role (ground, surface, text, accent,
     danger, pickup...), sampled from the captures or the real object; text pairs written
     `#fg on #bg` (4.5:1, 3:1 for large text and UI); check it in grayscale: player, danger and
     pickups must still read.
   - `## Type`: at most two families (licence-clean, self-hosted), a scale in px.
   - `## Bar`: below.
3. **Check:** `node <ui-review skill folder>/scripts/design-check.mjs` passes, and `design-critic`
   finds no pattern from [`SLOP.md`](../../ui-review/SLOP.md) in the drafts. Only then the vote
   card, then the build.
4. **Gate:** check 5 runs both on every UI PR (`gate.md`).

## Every time

- Full effort (yskills, 2026-10-18, Mondgarten looked underwhelming): from the next project on, give look, UI and UX everything (screen design, motion, juice, polish). Never scale design down because a project is a "test" or the first of its kind.

- Variants: any pick between variants is a vote card plus a criteria table judged by an evaluator that did not build them (Opus); one variant per unit, a rebuild replaces its branch, never a "-2" branch.

- Interaction map (Social app, 2026-10-26: screens alone were no spec): `design/INTERACTIONS.md` is a required output of any app or tool with items the user can change. Per item: every state, every tap and what it does, every way back (undo, remove, move), and what reload and the back button do (the rule: [`programmer.md`](programmer.md), View state in the URL). Benchmark it against two real pro apps of the category (captures in `design/reference/`, one line each: what they do on the same tap). Every datum it shows names its one source (`planner.md`, Data map). Screens without it are not delivered.
- Start from yskills' reference pictures in `design/refs/`, then `design/DESIGN.md`.
- Characters: one named reference picture each and the comparison sheet, per [`docs/character-workflow.md`](../../../../docs/character-workflow.md).
- Compare against the category leader at 1440px and 390px.
- The "looks very AI" list: [`SLOP.md`](../../ui-review/SLOP.md), including the default looks by hex; UI rules: `ui-review` SKILL.md (Every UI change).
- Copy real life first (`ui-review` SKILL.md), result Blender-level or current state of the art: before picking art, do one quick search
  for the best licence-clean option today (CC0/CC-BY packs, AI 3D generation with commercial rights,
  Mixamo-style animation) and say in the PR what was picked and why.
- Game look, not dashboard (HQ polish, 2026-10-06): one rounded font, numbers in it too (no monospace),
  sentence-case labels (no tracked uppercase micro-labels), status shown by things in the world (a
  bubble, a pose, a badge) rather than text chips, totals as a ledger line rather than three stat tiles.
- Pixel art: selective outlines (a dark shade of the fur each edge touches, lighter on top), never flat
  black; nearest-neighbour scaling only.
- Every view gets its own camera per screen shape: a tall phone looks down the room's long side and fills
  the height; check with screenshots at a real 390 css px (`isMobile` without a viewport meta lays the page
  out at 980 px and every phone finding is wrong).
- Phone framing in unit terms (Igelgarten, 2026-10-18): u = shorter screen side / 10; the hero is at least 2.9 u wide on a phone; the camera pulls back on narrow screens (a phone fits 17 units of garden); the title hero is about 340 px at 1440.

## UI/UX bar

Looks alone don't pass: the duo-test-style sofa shop (2026-10-08) looked fine and had no motion.
The Designer writes this bar into `design/DESIGN.md` (section `## Bar`, filled with the app's own
choices) before the first styled screen; the Tester checks every item on the preview with
Playwright (gate check 5) and `design-critic` judges the look.

- **Real-life model:** name the real object or app the screen copies, then what it does better.
- **Motion:** every tap shows a press state within 100 ms; enters and state changes run
  150-400 ms ease-out; one signature moment per app (the lesson-done burst, the item flying into
  the cart) that plays once; transform and opacity only; `prefers-reduced-motion` lands on the
  end state. Vue: `motion-v`.
- **States:** every data view has loading (a skeleton for waits of 1-10 s, never blank), empty
  (one sentence and the next action), error (plain German and a retry) and success; an offline
  page when it is a PWA.
- **Destructive actions** (incident 2026-10-26: Drop removed a scheduled draft with no confirm and
  no undo, and it stayed in the Plan and in Metricool): delete, drop, cancel and archive are soft
  deletes with a 10 s Undo toast; an item that is scheduled, queued or already handed to another
  service (a planned post, a Metricool slot, a sent order) asks first, says what else it removes
  (Plan, Metricool) and removes it there too, or refuses.
- **Lists** (yskills 2026-10-26: "if I have 10 videos I don't want to scroll, lean UX/UI"): a list
  shows 10 or more rows without scrolling on a 390 x 844 phone (12 at 1440 x 900), seeded with 12 items
  in the shots. A row shows what the item is, not what you can do with it: one-line title with ellipsis,
  one muted meta, icons for what it has; 44-64 px on a phone, 40-52 px on a laptop; hairline rows in one
  sheet, never floating cards. Actions go in swipe (trailing Remove with a 10 s Undo), laptop hover,
  long press for select, and always as a visible button in the opened item. Capture boxes collapse to one
  line until focused. Models: Linear, Things, Gmail, iOS Mail. First use: social
  `/mnt/project-files/social/2026-10-26-lean-lists/SPEC.md`.
- **Layout:** 390 and 1440 px shots, no sideways scroll at 320 px, the main action in thumb reach
  on a phone.
- **Accessibility (WCAG 2.2 AA):** text contrast 4.5:1, a visible focus ring, targets at least
  24 px (44 px for the main action), every control by keyboard, a label on every input,
  `lang="de"`.
- **First visit** (yskills, 2026-10-12, proven on Yland's island quest): when the main features
  aren't obvious at first sight (a map, a game, a tool), plan a short tutorial for them, or write
  why none is needed. Three to five steps, taught by doing (each ticks off when the visitor really
  does it), first visit only, skippable at any point, replayable from settings or the menu. A
  ghost hand or arrow shows the gesture once or twice; dim only around a control to find, never
  the content being taught.
- **Speed budget** (Lighthouse mobile on the preview): LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1,
  first-load JS ≤ 170 KB gzip, fonts self-hosted (DSGVO).

Sources: web.dev Core Web Vitals thresholds, NN/g response-time limits (0.1/1/10 s) and skeleton
screens, `impeccable` `reference/animate.md` (durations, reduced motion).

## Vote cards

How every visual choice reaches yskills (2026-10-18: no Artifacts, he does not want to clean up after them):

1. Each option is a draft rendered with Playwright at 390px and 1440px; a game scene or 3D shows the 1440px frame.
2. Save the shots as `/mnt/project-files/<project>/votes/<round>/<letter>-<name>-{390,1440}.png`.
3. The thread posts the real card with `request_decision` and attaches the option images to its reply (a decision card is text only), one line per option (letter, two-word name, the feel; recommendation starred with its reason).
4. The Project Manager posts the card in the project chat with the screenshots attached. The tap is the pick; "none, try again" is an option.
5. After the decision the thread locks the pick, `node scripts/approve.mjs lock --dir <thing folder> --image <picked shot> --decision "<his words>" --source <the round's options sheet> --msg <his message link>`, then deletes that round's folder (#703). [guard: test scripts/approve.test.mjs]

## Co-founder

Say plainly when a look is generic or off-brief and propose a better one with a reason; once yskills picks, build it as picked. (Co-founder rule, CLAUDE.md.)

## Lessons

Added at the end of each project (operator step 9): date, project and its type, what to do differently. Newest last; merge duplicates.

- 2026-10-06 (duo-test): yskills wanted it simple, Duolingo-like and good at full screen; the first pass was neither.
- 2026-10-06 (Claude Setup HQ, game page): the first pass read as a dashboard (mono numbers, caps labels, status chips, stat tiles) and left phones half empty; a design-critic round on real 390 px shots caught it.
- 2026-10-06 (Claude Setup HQ, team animals): yskills called the Kenney cube animals "not good" and the thread argued to keep them. A rejected look is final; the redo (hand-drawn pixel chibis) was what they wanted. Taste: cute cartoon or pixel, cozy, never a dashboard.
- 2026-10-06 (Claude Setup HQ, cozy pastel): yskills rejected pixel chibis as "not cute or cozy" and wanted the whole game asked about as one vibe, not characters alone; ask the vibe first with whole-scene mockups. Repaint a kit by material name in one palette table (`cozyKit`) instead of per prop, and keep tone mapping off on pastel scenes: ACES washed the pastels out to grey.
- 2026-10-06 (Claude Setup HQ, Kassenbuch): a money screen reads as a game when it copies paper money things (till receipt with a torn edge, squared cash-book page, bank-statement lines, payout envelope), not KPI tiles. Show net as the big number only when every fee is known, else gross with a plain note; review shots with mock figures are named `sample-*` and never published.
- 2026-10-06 (Claude Setup HQ, team animals, round 3): yskills judges cuteness by Animal Crossing villager standards and wants every character visibly dressed for its job (tie and clipboard, beret and brush, hoodie and headphones, cap and badge). Show two or three rendered directions with the same two or three dressed characters, one card, then build; they picked the plush look (long fur, button eyes, head seam, felt clothes) over villager and chibi proportions. People drawn as flat SVG were called "really bad drawn": draw people as 3D toon figurines (canvas-painted face on a sphere, lathe body, toon shading, outlines) or not at all. In a scene with sRGB output, convert hex colours with `convertSRGBToLinear()` or every pastel turns to milk.
- 2026-10-06 (Claude Setup HQ, team animals, round 4): the design-critic on the plush animals wanted the eyes at 12-14 % of head width (they were 7 %), a light muzzle instead of a dark blob, one oversized job prop per animal readable at 390 px, and the characters tied to the room's night light (an unlit rim glow made them shine in the dark; one shared rim uniform dimmed by the office clock fixes it). A critic's "drop the fur" is a taste call against yskills' pick and stays unfixed; the rest is fixed before the PR. Scale the whole rig (0.74 to 0.86) rather than the camera when phones show 40 px animals.
- 2026-10-07 (Claude Setup HQ, walking): yskills saw the team "walk through each other, no walking animation, too fast" and asked for common game rules. Characters that move need what any game gives them from day one: routes over a floor grid built from the scene's own furniture boxes (A*), queueing and giving way instead of overlap, a stand-up walk cycle whose stride follows distance walked, ease in and out at about 1 m/s, and spots on open floor chosen where the camera shows them on a phone. Prove it headless with a run that tracks the closest two walkers, not only stills. Menus follow game rules too: one panel open at a time, a tap outside closes it.
- 2026-10-07 (Claude Setup HQ, second character skin): models loaded from files must be tested in a browser with a real sample file before review: the untested build had every VRM 0 model's arms flipped (VRM 0 is turned round to face +z, so its bones' x and z rotations mirror), flat T-pose fingers and a wave that pointed. A dialogue scene frames the speaker as the subject: the card stands beside her on wide screens, never over her, the room's labels hide while she is there, replies are full-width rows of 44 px in a fresh order with no answer pre-focused. A file stored as base64 text grows by a third, so its upload cap sits a third under the store's limit.
- 2026-10-07 (Claude Setup HQ, Kassenbuch round 2): yskills found the money view unclear and missed the cents. Every amount anywhere on a page shows two decimals (one formatter, `de-DE`, 28,80 €), and every place that shows the same money (wall chart, laptop, Company, cash book) reads it from the same source, or one of them says a rounded 30 € next to a 28,80 €. Say the result in plain words ("Bleibt dir", "Kunden haben bezahlt", "Stripe-Gebühr"), not Netto/Brutto, and fold parts with no data yet into one quiet line instead of a heading each.
- 2026-10-18 (Igelgarten, game): yskills called the live game "holy ai slop" after four 5/5 gates: neon glow on every sprite, a SaaS-dark menu with stripe rows in a garden game, no palette or type decision. Fix: art direction first, `design-check.mjs` and `SLOP.md` in check 5.
- 2026-10-24 (MEMORY, TASTE): yskills rejected Igelgarten v1, Nachtwache, Bilderbuch, Pixel-Abend and Mondnacht as AI slop; a new look must not start from those names.
- 2026-10-06 (hq-cozy HANDOFF): a pixel check showed the "milky veil" on phones was the pastel palette itself, not an overlay: diagnose a washed look by sampling pixels before adding fixes.
- 2026-10-18 (Igelgarten designer-handoff-4): a clay or plasticine look can be faked with SVG lighting filters now; the real version wants Blender-baked sprites and is the heaviest to produce.
- 2026-10-18 (Mondgarten DESIGN, mondgarten-build): a woodblock look is cheap as vector plus one grain filter, with no baked sprites; the grain filter must stay under 2 ms a frame on a mid phone, chalk (Kreide) is the fallback. The build switched from a three.js world to a 2D canvas view (three removed, 0.1 MB flat build).
- 2026-10-26 (social app, art direction): the proxy now lets cloud threads reach live product sites, and the iTunes lookup API returns the real App Store screens of closed apps, so "the leaders were blocked" is no reason to fall back to GitHub stand-ins; that fallback produced the rejected v3 directions. `design-check.mjs` also counts captures in subfolders of `design/reference/` (#286).
- 2026-11-10 (Xin Xiao, game, art direction): check a look word against photos of the real place before drawing it. The brief said "neon"; four real night-market photos showed bulbs, tube lights, yellow tarps and blue stools and almost no neon, so the direction became lanterns and the vote went that way. Vote frames for a 3D game can be built headless in an hour: three.js primitives, toon materials, an HTML HUD on top, Playwright with SwiftShader; keep the source next to the frames. A brightness-threshold bloom lets lit skin glow: plan selective bloom on an emissive target. Wikimedia Commons rate-limits cloud threads after a few API calls (429 for minutes): one search, then `Special:FilePath` downloads with `curl --retry`, and expect to get four photos, not twenty.
- 2026-11-10 (Xin Xiao, round 2): the directions of a look vote come from different style families, one of them the realistic one, each shown next to a successful game of its family with its number; a tip in the brief ("low-poly instead of realistic") is a lead, not a constraint. Round 1 offered three low-poly variants and yskills called it. Before the first draft, look at the asset libraries that exist (`lib/` under STUDIO_ROOT, `config/paths.json`) and say what is game-ready and what is render-only. A realistic draft needs a human: Microsoft Rocketbox (MIT, FBX, biped bones posed by `rotateX/Y/Z` after load) and Poly Haven scans (CC0, glTF by API) give a fair frame in an hour; give the figure a chosen pose, a default pose reads as a bug in a still.

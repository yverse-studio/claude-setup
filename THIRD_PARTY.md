# Third-party content

## Everything Claude Code

Source: https://github.com/affaan-m/ECC (MIT, see licenses/ECC-LICENSE)
Version: 2.2.3
Commit: c05b2d6614f62f6db0047669aa4eefb223d478f9

Copied by scripts/sync-ecc.mjs from the list in config/ecc.json. Do not edit these by hand;
change config/ecc.json and re-run the script.

- skills/product-lens
- skills/vue-patterns
- skills/nuxt4-patterns
- skills/vite-patterns
- skills/api-design
- skills/database-migrations
- skills/e2e-testing
- skills/i18n-sync
- skills/seo
- skills/docker-patterns
- agents/architect
- agents/code-reviewer
- agents/typescript-reviewer
- agents/vue-reviewer
- agents/security-reviewer
- agents/database-reviewer
- agents/build-error-resolver
- agents/e2e-runner
- agents/silent-failure-hunter
- agents/a11y-architect
- agents/performance-optimizer
- agents/seo-specialist
- rules/ecc (typescript, vue, nuxt, web)

## Ponytail

Source: https://github.com/DietrichGebert/ponytail (MIT, see mods/setup-skills/skills/ponytail/LICENSE)
Version: 4.10.3
Commit: c982cd411abb53323c4baa1baa3c2f020b8d0b08

Only the core skill is copied, unchanged: mods/setup-skills/skills/ponytail/SKILL.md. Its hooks (which
re-inject the skill on every session start and subagent) and its five extra skills are left
out. Read in full before adding; it runs nothing and makes no network calls.

## Impeccable

Source: https://github.com/pbakaus/impeccable (Apache-2.0, see licenses/IMPECCABLE-LICENSE)
Version: skill 4.5.0
Commit: 6e802bd

Copied unchanged into mods/setup-skills/skills/impeccable. Read before adding: the skill is instructions
plus reference files; `scripts/impeccable detect` downloads the engine binary from the project's
GitHub releases and checks its sha256 before running it. It sends no code anywhere.

## Vercel Web Interface Guidelines

Source: https://github.com/vercel-labs/web-interface-guidelines (MIT, see
licenses/WEB-INTERFACE-GUIDELINES-LICENSE)
Commit: e3d624b

The guideline text is pinned in mods/setup-skills/skills/web-interface-guidelines/SKILL.md instead of
fetched live, so a review never needs a web read.

## claude-video (watch)

Source: https://github.com/bradautomates/claude-video (MIT, see licenses/CLAUDE-VIDEO-LICENSE)
Version: 0.3.2
Commit: 03ceb42

Copied into mods/setup-skills/skills/watch: SKILL.md and scripts/, minus the packaging script
build-skill.sh. The plugin's SessionStart hook (a setup check) is left out. Two local changes,
from a security review: keys are never read from the current project's `.env`
(`scripts/config.py`), and yt-dlp runs from a fresh private directory so a repo's `yt-dlp.conf` can't
add options (`scripts/download.py`). Read in full before
adding: standard-library Python that runs yt-dlp and ffmpeg. It talks only to the video site,
and to Gemini, Groq or OpenAI when a key for one is set in the environment or
~/.config/watch/.env. Optional WhisperX setup downloads uv and
PyTorch.

## Kenney Furniture Kit

Source: https://kenney.nl/assets/furniture-kit (CC0 1.0, no attribution required)

The pieces HQ's desk room uses are packed into `office-kit.js` in yverse-studio/company-xy by its
`scripts/office-kit.mjs`. Do not edit the packed file; change the script's list and re-run it.

## Floor guard

Source: https://github.com/addyosmani/agent-skills (MIT, see licenses/AGENT-SKILLS-LICENSE),
`skills/constraint-driven-development/references/floor-guard.md`. Adapted (diff plumbing and exit
codes kept; the CONSTRAINTS.md checks dropped; test, threshold and `floor-ok` rules added) as
`mods/setup-skills/skills/publish/templates/new-project/scripts/floor-guard.mjs`. Read, not run, before copying.

## Lessons step

Ideas, not copied text: Every's compound-engineering `ce-compound` (durable-lesson bar,
https://github.com/EveryInc/compound-engineering-plugin, MIT) and Matt Pocock's skills retro
("build the check, don't write the rule", https://github.com/mattpocock/skills, MIT). Read from
shallow clones, then written as our own lines in `docs/WORKFLOW.md` (Learning).

## Game-dev skill references (game-3d)

Read in full before copying (2026-10-07, thread "Researcher: 3D game path"): plain SKILL.md and
reference text, no hooks or MCP config, nothing that phones home.

- https://github.com/gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, LICENSE and
  NOTICE kept next to the copies), commit d4b0e35: `skills/disciplines/game-feel`,
  `level-design`, `audio-design`, `performance-optimization`, `camera-systems`,
  `skills/workflows/steam-publish`, copied into `mods/setup-domains/skills/game-3d/refs/gamedev-skills/` (its `skills/web-engines/threejs-*` copies were removed on 2026-11-30, see cloudai-x below).
- https://github.com/majidmanzarpour/threejs-game-skills (MIT), commit 8286774:
  `skills/threejs-gameplay-systems` (with its Vite + TypeScript scaffold, a local copy script and
  no npm postinstall), `threejs-aaa-graphics-builder`, `threejs-qa-release`, copied into
  `mods/setup-domains/skills/game-3d/refs/threejs-game-skills/`. Left out on purpose: the `-generator`
  skills (Tripo, Gemini, ElevenLabs paid APIs), the `game-director` skill and its credential
  probe script (it sources shell rc files), and `AGENTS.md`.
- https://github.com/cloudai-x/threejs-skills (MIT, LICENSE kept next to the copies), commit
  0e18186 (2026-11-30, thread "Add gaming and Three.js skills"): the twelve `skills/threejs-*`
  SKILL.md files, copied into `mods/setup-domains/skills/game-3d/refs/threejs-api/`. Plain markdown, no
  scripts. Left out: `threejs-react-three-fiber` (our games use no React). The gamedev-skills
  copies `threejs-scene-setup`, `threejs-gltf-loading` and `threejs-materials-lighting` were
  removed as superseded.
- https://github.com/gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, LICENSE and NOTICE
  already kept next to the copies), `skills/disciplines/game-ai` with its two `references/` files,
  copied on 2026-12-23 (main, file says verified 2026-11-11; the older commit d4b0e35 above is
  the rest) into `mods/setup-domains/skills/game-3d/refs/gamedev-skills/game-ai/`. NOTICE and LICENSE
  compared with the copies: identical.
- https://github.com/ndragun92/gamedev-craft (MIT, (c) 2026 Nemanja Dragun, LICENSE kept at
  `refs/gamedev-craft/LICENSE`, no NOTICE in the repo), `skills/gamedev-craft-character-animation/SKILL.md`,
  copied on 2026-12-23 (main) into `mods/setup-domains/skills/game-3d/refs/gamedev-craft/character-animation/`.
  Both read in full before copying (thread "Add animation and game AI skills"): plain text, no scripts
  called, nothing beyond the topic; fetched as raw files, nothing cloned or run.
- `game-study` names open-source repos to read (Sketchbook, Yuka, Dive, recast-navigation-js,
  instanced-mesh, three-mesh-bvh, three-vrm, SimonDev tutorials; MIT; n8ao CC0; postprocessing
  zlib). Nothing of them is copied here; a game that copies code adds its own row.

## Slop list: default looks and button labels

Ideas and quoted hex values, reworded, none copied as text, into `mods/setup-skills/skills/ui-review/SLOP.md`
(18 to 23) and `scripts/design-check.mjs`. Read from shallow clones:

- five AI-default traits, their hex values and the button-label rule: Anthropic `skills/frontend-design/SKILL.md`
  (https://github.com/anthropics/skills, Apache-2.0, commit dbd4588)
- "give hex codes, not bans": oh-my-claudecode `agents/designer.md` (https://github.com/Yeachan-Heo/oh-my-claudecode, MIT, commit 6688a30)
- specific button labels: gstack `design-review/SKILL.md` (https://github.com/garrytan/gstack, MIT, commit 25dbe34)

## Reviewer upgrades

Ideas, reworded, none copied verbatim, into `.claude/skills/operator/roles/reviewer.md` (Report):

- quote the motivating line of every finding: Every compound-engineering-plugin
  (https://github.com/EveryInc/compound-engineering-plugin, MIT, commit 2e41b44,
  `skills/ce-code-review/references/depth-paths.md`)
- list what was set aside ("Declined to judge"): superpowers (https://github.com/obra/superpowers, MIT,
  commit bb92a77, `skills/requesting-code-review/code-reviewer.md`)
- "would verification fail if it broke?": BMAD-METHOD (https://github.com/bmad-code-org/BMAD-METHOD, MIT,
  commit 85186ed, `skills/bmad-review/references/lens-verification-gap.md`)

Copyright (c) 2025 Every; (c) 2025 Jesse Vincent; (c) 2025 BMad Code, LLC. MIT licence text:
https://opensource.org/license/mit

## Research method

Ideas, reworded, none copied verbatim, into `.claude/skills/operator/roles/researcher.md` (Method):

- primary sources only, follow every claim to the source that owns it, one cited file: Matt Pocock's
  skills (https://github.com/mattpocock/skills, MIT, commit 49dd158, `skills/engineering/research/SKILL.md`)
- describe what exists before judging it, file paths and line numbers on every finding, fresh
  reading instead of old notes: HumanLayer (https://github.com/humanlayer/humanlayer, Apache-2.0,
  commit 99abe67, `.claude/commands/research_codebase.md`)

## Playtest method

Ideas, reworded, only short quotes attributed in place, into `.claude/skills/operator/roles/playtester.md` (Method). Read 2026-10-18, each from the owner's file:

- Valve, "Sound Practices of Games Business and Design", Brian Jacobson, slides (© 2007 Valve Corporation, read only, no licence to copy): https://cdn.steamstatic.com/apps/valve/2005/AGDC2005_SoundPractices.pdf. Slides "Running a Good Playtest" and "Questioning Playtesters": check whether testers have the experience designed, use external testers, say nothing to them, have them think aloud, do not rely on questions, learn from what they do not experience. Used for: the blind first pass and the evidence-over-opinion rule.
- Jesse Schell, "Playtesting Games 101", lecture slides from *The Art of Game Design* (read only): https://stewart.sdsu.edu/cs583_spr2013/LearningXNA4_lects/JesseSchell_playtesting101.pdf. Slides "Playtesting - why / what": go in with written questions, "I won't provide help", take copious notes (about one new problem a minute in the Half-Life sessions), watch for boredom and confusion, do not defend the game. Used for: questions before play, the think-aloud log, the findings list.
- Nielsen Norman Group, "How Many Test Users in a Usability Study?": https://www.nngroup.com/articles/how-many-test-users/. Its answer is five users for a qualitative study. Used for: the rule that one agent tester is one tester and a pass is not a forecast.
- Playwright docs, https://playwright.dev/docs/videos (`recordVideo`), https://playwright.dev/docs/emulation (`hasTouch`, devices) and https://playwright.dev/docs/api/class-browsertype (`executablePath`). Used for: how the Playtester records and emulates touch.

Not read: Graham McAllister, "Implementing an In-House Playtesting Process" (GDC 2010, https://gdcvault.com/play/1016497/contactUs), only its abstract is public.

## Content design method

Ideas, reworded, only short quotes attributed in place, into `.claude/skills/operator/roles/content-designer.md` (Method) and `mods/setup-skills/skills/ui-review/scripts/copy-check.mjs`. Read 2026-10-18, each from the owner's file:

- GOV.UK Service Manual, "What each role does in a service team", https://www.gov.uk/service-manual/the-team/content-designer (page on gov.uk, Open Government Licence v3.0 unless marked otherwise). Says the content designer plans content from user needs, writes clear usable accessible content, reviews it, and challenges requests that do not serve users. Used for: why the role exists, steps 1 and 8.
- EveryInc/compound-engineering-plugin, `skills/ce-noslop/SKILL.md` and `references/patterns.md` (MIT, copyright Every, commit 2e41b44, https://github.com/EveryInc/compound-engineering-plugin). Seven sentence tests and a catalog of 41 tells. Used for: Method step 5 and the promo-word and "not just X" rules of `copy-check.mjs`; no text copied. German tells are our own starting list.

Not read: ce-noslop `references/terminology.md`, GOV.UK's content designer job description (.odt).

## Analytics method

Ideas, reworded, only short quotes attributed in place, into `.claude/skills/operator/roles/analytics.md` (Method, Tools) and `mods/setup-skills/skills/market/scripts/analytics-check.mjs`. Read 2026-10-18, each from the owner's file or page:

- Twilio Segment, "Data Collection Best Practices", https://www.twilio.com/docs/segment/protocols/tracking-plan/best-practices. Says to define business objectives, keep one Tracking Plan as the single source of truth, limit it to "a minimal number of core events with rich properties", pick one casing (Title Case events, snake_case properties) and never build event or property names from dynamic values. Used for: Method steps 1 to 3 and the name rules of `analytics-check.mjs`; no text copied.
- GOV.UK Service Manual, "What each role does in a service team", https://www.gov.uk/service-manual/the-team/content-designer (Open Government Licence v3.0). Lists the performance analyst under roles a team may need. Used for: why the role exists.
- Vendor pages for prices and privacy claims, read 2026-10-18: https://umami.is/pricing, https://plausible.io (pricing section), https://posthog.com/docs/product-analytics/pricing.md, https://www.cloudflare.com/web-analytics/; PostHog's cookie and banner wording read 2026-10-18 from https://posthog.com/docs/privacy/gdpr-compliance and https://posthog.com/docs/product-analytics/cookieless-tracking.md. Licences from the repos' own files: umami-software/umami `LICENSE` (MIT), plausible/analytics `LICENSE.md` (AGPL-3.0). Used for: the Tools table; figures are copied as read, no code taken.

Not read: whether PostHog session replay needs consent; whether Cloudflare Web Analytics has custom events; Plausible's and Umami's own data-processing terms; any German authority's view (DSK, BfDI) on cookieless tools, so "cookieless" here is the vendors' claim and `legal` decides before launch.


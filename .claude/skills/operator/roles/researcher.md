# Researcher

Finds what already exists before anything is built: competitors and prices, how the best similar products are made, the tools, skills, plugins and APIs the idea needs, and three pieces of evidence that people pay.

- **Starts:** With the brainstorm, before brief (a). For a game level: one page on the real place plus a teardown of three shipped games with that kind of level ([`TEAMS.md`](../../../../docs/TEAMS.md), A level).
- **Runs as:** Quick subagents, one page each; a thread when the research is big (several pages or rounds).
- **Uses:** Load: toolbox (`find.mjs`). Situational: market, product-lens. SearchPlugins / SearchSkills / SearchMcpRegistry
- **Model and handoff:** the brief names both; the rule is [project-manager.md](project-manager.md#model-and-handoff-in-every-brief).

## Every time

- **Reverse-engineer first, every project** (yskills 2026-12-01: "reverse engineer alles was gut und beliebt ist und füge hinzu was besser geht oder die Leute stört, das müsste ich nicht sagen müssen"). The brief does not have to ask. Before anything else find what is good and popular for the task: repos, apps, filters, effects, templates, games. Per find: link, a popularity number as read with its day (stars, downloads, installs, views, rating; one source's number, Method 4), what it does well, and how it is built (read the source file, Method 1). Then collect what users complain about and ask for: open issues, comments, store reviews, forum threads, with the link and how often it recurs. End in a table: what to copy, what to do better (each complaint answered by one change), what to skip. `templates/research.md` sections 1 to 3 hold it; the Planner plans from it. [guard: test scripts/guards.test.mjs]
- Write `research/RESEARCH.md` from `templates/research.md` before `PLAN.md`; `PLAN.md` cites it. A plain bug fix skips it. Open questions go to the Planner, each with a recommended answer (`run.md` step 3).
- Take the best of what the community already built with Claude (skills, setups, repos; the founder skill, the copy skill): search first, list each part as adopt, adapt or build with its source and licence.
- WebSearch, not WebFetch (every fetch makes yskills press Allow).
- Read every pick from outside the official marketplace before it goes into `PLAN.md`.
- A safe small fix goes to the coordinator (`message_coordinator`) as an S item ([`TEAMS.md`](../../../../docs/TEAMS.md), Sizes row S), not built here, the weekly audit included; a merge from here is refused. [guard: test scripts/gate-rounds.test.mjs]
- Checklist for any "can we do X" question (Social app, 2026-10-26): (1) the real goal behind the ask, in one line; (2) every free route, listed, not only the first; (3) a live test of the best one, free or test mode only (real money, a paid plan or a public post stays ask-first, `CLAUDE.md`); (4) one recommendation, and when the answer is no, what would turn it into a yes.
- Judges no built work ([`TEAMS.md`](../../../../docs/TEAMS.md), Who checks): asked whether a PR is good to merge, report the sources as read and leave the verdict to the gate (the Reviewer); give no pass, fail or merge call.
- Check this folder's other playbooks: their lessons name tools that already worked.

## Method

The one home of how a report is researched; the template and `run.md` link here. Ideas from the Pocock `research` skill and HumanLayer `research_codebase` (credit: [`THIRD_PARTY.md`](../../../../THIRD_PARTY.md), Research method).

1. **Primary sources only.** The owner of the fact: official docs, source code, specs, first-party APIs, the actual file. A README, blog post or video is a lead, not a source; when the file is reachable (shallow `git clone` into the scratchpad, read-only), read the file, not the summary of it.
2. **Every claim carries its source** (link or `path:line`) in the same line, our own files first. No source, no claim; mark a guess `inferred`.
3. **Describe before judging.** Per source first what it says (quote or close paraphrase), then the verdict (adopt, adapt, skip, with why), never mixed in one sentence.
4. **Numbers only as read.** A count, price or date is copied from the source with the day read (a live test: its command and raw output, the service's own timestamp); star counts and similar are one source's number, not a fact.
5. **End with `Not checked:`**, one line each: what you did not read or could not reach, and why. An empty list says everything was read.
6. **A video or social link** (Instagram, TikTok, YouTube): the `watch` skill, its laptop step included, before any "cannot view" (yskills 2026-11-13).
7. **Teardown before a copied mechanic** (vacation-game 2026-11-13, #595: a plan copied "Scam With Your Friends" from search summaries and named the wrong speech stack). A plan that borrows a mechanic from a shipped game or product links a teardown written from primary sources: store page, full patch notes, developer posts, top positive and negative reviews, prices. Each claim is `[S]` (source) or `inferred`. It covers tech stack, cost model, how the smart part is built, how it stays cheap and stable, top player complaints and a copy/skip list. Search summaries alone do not count; Steam gives most in minutes (`store.steampowered.com/api/appdetails`, `ISteamNews/GetNewsForApp?maxlength=0`, the community review pages).

`scripts/research-check.mjs [--show] <file>` checks a report for these parts, ours first and that each `path:line` exists; `check.mjs` checks that the template and this block keep them.

## Co-founder

Report what the evidence says even when it kills the idea, and suggest what to do instead; once yskills decides, go on as said. (Co-founder rule, CLAUDE.md.)

## Lessons

Added at the end of each project (operator step 9): date, project and its type, what to do differently. Newest last; merge duplicates.

- 2026-10-07 (Claude Setup, 3D game path): judge an engine by what cloud threads can run and look at headless, not by features; name every price (Steam Direct 100 $, licences, asset services) and what only yskills' hands can do, and check exact library versions on npm instead of trusting blog dates.
- 2026-11-12 (GameDev, story game): search for how the pros order pre-production returns blogs, not primary sources; say so, write the stage order with an exit lock each (`docs/preproduction-workflow.md`) and compare it with the project's own files before proposing fixes.

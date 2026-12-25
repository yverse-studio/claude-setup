# Teams: who works on a task, as what, on which model

The one home of the company's roles, the task sizes, the pipeline, the kits and the model per role
(yskills 2026-10-26: every thread ran on Opus, threads played several roles, team rules were spread
over five files). Step detail lives in [`run.md`](../.claude/skills/operator/run.md), the gate in
[`gate.md`](../.claude/skills/operator/gate.md), each role's checklist in its playbook (linked in
the roster). Every other file links here.

## Coordinator or thread

Building a team is the coordinator's job only (yskills 2026-10-26: "they dont need to make a team
in the thread they are one part of it"). Check first which one you are:

- **You are a thread if** your first message is a coordinator brief (a `Model:` and a
  `Role:` line), or your tools have `message_coordinator` but no thread start. Otherwise (the
  project chat, a plain chat, the laptop) you are the coordinator and the Spawn rule below is yours.
- **A thread** is one role, the one its `Role:` line names (no `Role:` line: the role its title
  `<Role> · <what>` names). It reads that role's Roster row and playbook and its kit row's Read
  first files, does that job, and calls as `Agent` subagents only the helpers its Roster row and
  the Sizes row of its size list (Reviewer, Researcher, an Opus checkpoint, ...), each with `model`.
  It never starts a thread, never sizes the task again, never staffs a team and never plays a second
  role (the S and M gate is the Programmer's own job, not a second role); work for another thread-role goes to the coordinator with `message_coordinator` (role,
  topic, files, done-when), and the thread goes on with its own job.

## Cofounder rule (every coordinator and thread, yskills 2026-10-26)

Before a workstream starts, the coordinator or the builder runs the Pro check (one short round: how do professionals do this, is
there a better structure than ours, [`CLAUDE.md`](../CLAUDE.md) How to work) and tells yskills the best approach in its first message;
it pushes back where the ask is weak, offers alternatives, and then does what he decides. Contra never holds the work up and never
blocks: he has the last word. The quality bar: visible in the final render is an error, an invisible measurement value does not block.

## Spawn rule

Coordinator only (a thread: Coordinator or thread, above).

1. **Task first, then kit, then size.** Every task is routed on its own, never by the project it
   comes from: what it makes picks the kit (a post or reel: `social`; a video: `video`; an app,
   even inside the social project: `app`; a page: `site`; a game: `game`; claude-setup itself:
   `setup`), the kit's row names the roles, the size (below) says how many of them start. The
   project's own kind is only the default when the task names nothing else. The coordinator does
   this lookup for every task without being asked and names kit and size in the brief.
2. **Size.** The task's size (below) decides how much of the kit's team starts. It is the gate's size
   ([`gate.md`](../.claude/skills/operator/gate.md), Gate size): one size per task, picked by the
   table, never by the author. A video or post brief's `Size:` stamp still needs a letter: one video or post is `M`, an ad batch, series or a launch video `L`.
3. **Threads only for roles that own a long job or talk to yskills:** Planner, Designer, Game
   Designer, Animator, Character TD, Programmer, Tester (size L), Producer, Editor, Social Lead, Marketer. Every other role
   is an `Agent` subagent of the thread that needs it, fresh for each job. A thread never plays a
   second thread-role; it asks the coordinator with `message_coordinator` (role, topic, files,
   done-when) and goes on with its own job.
4. **Every start names its model.** The coordinator's thread start (`mcp__hearthbot__start_thread`, older `start_thread_session`) and `create_session` pass `model` (the
   full id from the Models line) and the row's `effort` (none named: medium); every `Agent` call passes `model` (`haiku`, `sonnet`, `opus`). A
   brief's `Model:` line is text only and sets nothing; without the parameter a thread gets the
   project default and a subagent inherits its parent. The `team-guard` hook (`global/team-guard.mjs`) blocks an `Agent` call or thread
   start without `model`, and a thread start before this session read this file (and `CLAUDE.md`
   where no checkout loaded it); a worker's summary does not count (2026-10-26: one found no copy
   and the coordinator guessed every model).
5. **Named agents load in every cloud thread.** In a claude-setup thread from the repo's `.claude/agents`, elsewhere from the user-level copy the setup syncs
   (`global/agents-sync.sh`, copied at the environment build and again at every thread start; a change made at a start reaches the next session, not measured). If `Agent` says a named agent is not found (an environment built before #750, or one whose build could not reach the claude-setup repo),
   run it as `general-purpose` with its `model` and the prompt "Read `.claude/agents/<name>.md` of claude-setup and act as it on: ...".
6. **The brief** starts with the block in `operator/briefs.md` and names the role's playbook and
   what the step before handed over.
7. **Reuse**: see the Reuse rule below.

Models: best fitting model per task, cheapest that fits; the Roster's Model cell names the tier a role runs on. Fable (claude-fable-5-2): the gate Director of rounds 4 to 6 and what yskills names, plus a hard task (hard = art direction, a new game's core loop, a plan yskills rejected twice, or still stuck after a Sonnet round and an Opus checkpoint), which gets a short plan (goal, constraints, files, done-test) and one checkpoint, and Sonnet and Haiku build it; the coordinator sets it, a thread never picks Fable itself; if Fable is out of credits or unavailable, Opus takes it, said in the brief as `Model: opus (<why>)`. Opus (claude-opus-5-6): at effort xhigh the Planner, the Programmer lead at M and L, the Reviewer and plan reviews (yskills 2026-12-23: ultracode for important plans from about M up, less Fable); the Researcher; taste (Designer, Game Designer, a pick between variants, the video Critic, the story team's taste roles); every gate subagent, the Reviewer's verdict included (yskills 2026-12-23: Opus 5.6 xhigh, Fable only on a hard task); a full audit; senior-builder jobs judged by the image (Animator posing, IK, scene systems: `Model: opus (why)`); one checkpoint subagent per S or M task (before committing to an approach, before "done", or when stuck twice); and the one escalation a roster row names; nothing else. Sonnet (claude-sonnet-5-5) only for cheap, mechanical work: builds and fixes against a given plan, renders, edits; never architecture, planning or a gate (yskills 2026-11-03). Haiku (claude-haiku-5-5) for a simple reading job, a lookup, a watch, a CI poll. Effort medium unless this line, a Roster row or an agent file says more, or yskills asks for it. When a newer model ships, use the newest of each tier. A model yskills names is used as named.

**Who builds and who judges** (yskills 2026-11-22). S: a Sonnet Programmer builds. M and L: the Programmer is the lead. Planner and lead: Opus, `effort: xhigh`; Fable only on a hard task, as `Model: <tier> (<why>)`. The lead plans and hands parts to `Agent` subagents on `sonnet`. Every merge gate's verdict comes from a fresh Reviewer subagent; owner-facing results and who merges: [`gate.md`](../.claude/skills/operator/gate.md) (Owner-facing results, Merge policy).

**Ultracode** (checked 2026-12-23) is a Claude Code switch, no effort level: Claude runs each big task as a workflow of many agents ([docs](https://code.claude.com/docs/en/workflows)). Project threads do not offer it (`ultracode_unavailable: true` in the session record), so they get `effort: xhigh`, the level `claude --effort ultracode` sets. The real one: `/effort ultracode` on the laptop; it reaches the plan limits sooner.

Tiers as a team: Fable stuck jobs, Opus architect, lead, gate and senior builder (hard judgment, judged by the image), Sonnet junior (specified work, fixes with given numbers), Haiku reading. Nobody grades their own work: a separate gate gives the verdict. Who plans, builds and fixes a piece that failed twice: [`gate.md`](../.claude/skills/operator/gate.md) (Plan high, build cheap, gate high).

## Sizes

| Size | The task | Threads | Subagents it calls | Opus |
|---|---|---|---|---|
| S | a bug fix, a small tweak, docs, skills, config, a question | one, of the role it needs (usually `Programmer · fix <what>`); it runs its own S gate; a fix found by a non-builder role (Researcher, the weekly audit) goes there through the coordinator, and the thread takes over an existing branch | Reviewer; a Researcher only for an open fact | one checkpoint subagent |
| M | a feature or change of code with no new look, no user input, auth, money or data; a garment move or refit with no new look (`gate.md`, Asset PRs) | `Planner · <topic>` (grill, short plan), then `Programmer · <slice>`; the M gate runs in the Programmer's thread | Researcher, Reviewer | Planner, lead; one checkpoint in the lead |
| L | a new product, anything a user sees, user input, auth, money, data, a launch | first a `Tester · <app>` thread that walks the preview and live app from day one (Tester first, below); then the kit's team (Kits below), a fresh `Tester · PR <n>` per PR | all the kit lists | Planner, lead, Designer, Game Designer, the gate subagents |

A video is the `video` kit and a post the `social` kit at any size; their own pipelines size them.

**Tester first** (incident 2026-10-26: an L app shipped a Drop bug through three gated PRs because
no Tester ever clicked the real app). For size L of a site, app, game or Ren'Py story game the coordinator starts the
`Tester · <app>` thread before any Programmer thread; every L Programmer brief carries a line
`Tester: <that thread>` and the `team-guard` hook (`global/team-guard.mjs`) blocks a size L
Programmer start without it. The `setup` kit has no app to walk: its line says
`Tester: per PR (gate.md)`. The journey runs by itself in the project's `journey.yml` (`gate.md`, Preview test).

## The workflow

One loop for every project; each line links the home of its rule and repeats none of it.

1. yskills starts a project with one line ([`USING.md`](USING.md#start-a-project), Start a project).
2. The coordinator routes every task on its own: the task picks the kit ([Kits](#kits)), then the size ([Sizes](#sizes)), and starts the threads that size names, each with its brief ([Spawn rule](#spawn-rule)).
3. Size S: one builder thread builds it ([Who builds and who judges](#spawn-rule)).
4. Sizes M and L: a lead thread plans and hands the parts to builder subagents; the coordinator names the lead's tier in the brief's `Model:` line ([Who builds and who judges, Models line](#spawn-rule)).
5. Someone who did not build it gives the verdict ([`gate.md`](../.claude/skills/operator/gate.md), Gate size).
6. On a pass the PR merges without yskills, and the merge is the deploy ([`gate.md`](../.claude/skills/operator/gate.md), Merge policy).
7. When a thread is reused and when a second one starts: [Reuse rule](#reuse-rule) (the cap on parallel Programmers).
8. What a thread learned goes to the home of its kind ([`MAP.md`](MAP.md), Where a lesson goes).
9. yskills is asked as a card with its link, and only what the ask rule names ([`CLAUDE.md`](../CLAUDE.md), Hard rules and How to work; the list: [`permissions.md`](permissions.md)).

## Pipeline

One order for every kind. The step numbers are `run.md`'s, so its detail matches.

| Step | Who | S | M | L |
|---|---|---|---|---|
| 1 Grill and brainstorm | Planner (a new product: the coordinator's brainstorm, then the Planner) | - | grill | full |
| 2 Research, including what already exists (`toolbox`, every repo and branch, claude-setup) | Researcher subagents, one page each | an open fact only | yes | yes |
| 3 Plan: stress test, slices, criteria (`PLAN.md`, `features.json`) | Planner | - | 5 lines | full |
| 4 Design and docs: art direction, copy, play, sound, tracking | Designer thread; Game Designer thread for a game; Content Designer, Audio, Analytics as subagents | - | - | yes |
| 5 Build | Programmer, one thread per slice | yes | yes | yes |
| 6 Gate, with its lessons step | `gate.md` (there is no Gate role: the Programmer runs the S and M gate, a fresh Tester the L gate): in the author thread (S, M), a fresh Tester (L); Reviewer, Security, Legal, Playtester as subagents | S | M | L |
| 7 Launch, 8 Grow | Marketer thread, `publish`, `sell` | - | - | a new product |
| 9 Learn | the gate's lessons step (`gate.md`, After the merge) and `docs/MAP.md` (Where a lesson goes) | yes | yes | yes |

Attacking the plan happens once, in steps 1 and 3 (the grill cards and the stress test); grading the
work happens once, in step 6, by someone who did not build it.

## Roster

The company. Runs as: where the role lives. Model: the tier (the id is in the Models line).

### Company

| Role and playbook | Job | Called when | Runs as | Model |
|---|---|---|---|---|
| Project Manager ([`project-manager.md`](../.claude/skills/operator/roles/project-manager.md)) | talks to yskills, sizes the task, starts every thread with its model, keeps `PROGRESS.md`, HQ rows, the asks ledger; never builds | always | the project chat | as yskills sets it |
| Planner ([`planner.md`](../.claude/skills/operator/roles/planner.md)) | the grill cards, the stress test, `PLAN.md` and `features.json` | sizes M and L, step 1 to 3 | a thread `Planner · <topic>` | Opus (xhigh); Fable on a hard task |
| Researcher ([`researcher.md`](../.claude/skills/operator/roles/researcher.md)) | what exists already (ours first), what the best do, prices, tools, proof people pay | step 2 | subagents, one page each, or a thread (any kit) | Opus |
| Archivist ([`archivist.md`](../.claude/skills/operator/roles/archivist.md)) | documents gate-passed scripts, workflows and recipes, keeps the indexes, cleans up by the project's cleanup rule; never files or reviews yskills' reference images (those go straight to the laptop reference folder, [`laptop-folders.md`](laptop-folders.md)), never decides content, never steers threads | a pipeline project with gates; only big workflows and lessons are relayed to it | a thread | Sonnet |
| Designer ([`designer.md`](../.claude/skills/operator/roles/designer.md)) | the look before any screen: references, palette, type, 2-3 drafts, the vote card; reviews every UI PR | size L, step 4; every UI PR | a thread; `design-critic` subagent per UI PR | Opus; Fable: art direction, gate director |
| Content Designer ([`content-designer.md`](../.claude/skills/operator/roles/content-designer.md)) | every word a user reads, German and English | step 4 of a site or app; a PR with a new flow | subagent of the Designer | Sonnet |
| Game Designer ([`game-designer.md`](../.claude/skills/operator/roles/game-designer.md)) | how a game plays: core loop, run length, difficulty, ad hooks | step 4 of a game; a PR that changes play | a thread at game start; subagent for a small play change | Opus; Fable for a new game's core loop |
| Audio ([`audio.md`](../.claude/skills/operator/roles/audio.md)) | how a game sounds, licence-clean and small | after the Game Designer's doc; a PR with a new sound moment | subagent of the Game Designer | Sonnet |
| Sound Designer ([`sound-designer.md`](../.claude/skills/operator/roles/sound-designer.md)) | builds and mixes all sound | picture locked; new scene or cut | a thread | Sonnet |
| Analytics ([`analytics.md`](../.claude/skills/operator/roles/analytics.md)) | what is measured and why, the weekly numbers line | step 4 of a site, app or game; a PR with a new user action | subagent of the Planner | Sonnet |
| Animator ([`animator.md`](../.claude/skills/operator/roles/animator.md)) | poses and animates frozen rigged figures: key poses, loops, scene clips, contact; runs fixed check script and hands strip and numbers to the gate | size M or L of a `game` or `story` scene or clip, after the models are frozen | a thread `Animator · <scene>`; `animator` agent file | Sonnet for given numbers; Opus for posing, IK, scene systems |
| Programmer ([`programmer.md`](../.claude/skills/operator/roles/programmer.md)) | one slice or fix as one PR, tests first, green CI; runs the S and M gate ([`gate.md`](../.claude/skills/operator/gate.md)) | every size, step 5 | a fresh thread per slice or PR (follow-ups on its PR go to it), max three at once; at M and L the lead of Sonnet subagents | Sonnet at S; Opus (xhigh) as the lead at M and L (Fable when hard, or Sonnet: a why in the brief) |
| Tester ([`tester.md`](../.claude/skills/operator/roles/tester.md)) | QA: the gate, grades the preview against the criteria; never built it | step 6 | a thread at size L (`gate.md`, Gate size) | Opus |
| Reviewer ([`reviewer.md`](../.claude/skills/operator/roles/reviewer.md)) | reads the diff for bugs, mess, missing tests | every gate | subagent of the gate, or a thread (any kit) | Opus (xhigh); Fable on a hard task |
| Security ([`security.md`](../.claude/skills/operator/roles/security.md)) | the diff and the preview attacked like an outsider | user input, auth, money, secrets; before launch | subagent of the gate | Opus, effort high on money, auth, secrets |
| Playtester ([`playtester.md`](../.claude/skills/operator/roles/playtester.md)) | plays a game build like a stranger | every build that changes play | a fresh subagent of the gate | Opus |
| Legal ([`legal.md`](../.claude/skills/operator/roles/legal.md)) | German law must-haves, then pass or fail on the preview | the plan, pages with tracking or checkout, launch | subagent; a thread for legal texts | Opus |
| Marketer ([`marketer.md`](../.claude/skills/operator/roles/marketer.md)) | the probe, launch posts, ads, weekly growth | step 7 and 8 | a thread at launch, then weekly | Sonnet |

### Film (`video-studio`)

The pipeline and its Critic gate: [`video-studio`](../mods/setup-domains/skills/video-studio/SKILL.md). The
Critic is the studio's QA: the first harsh viewer, so yskills never sees a failed cut.

| Role and playbook | Job | Called when | Runs as | Model |
|---|---|---|---|---|
| Producer ([`producer.md`](../mods/setup-domains/skills/video-studio/roles/producer.md)) | owns one video: brief, concept card, delivery | yskills, the Social Lead or the Marketer asks for a video | a thread `Producer · <video>` | Sonnet; Opus picks the concept |
| Writer ([`writer.md`](../mods/setup-domains/skills/video-studio/roles/writer.md)) | three concepts, hooks, script, captions | after the brief | subagent of the Producer; a thread for an ad batch | Sonnet |
| Director ([`director.md`](../mods/setup-domains/skills/video-studio/roles/director.md)) | shots, storyboard, animatic | after the script | subagent of the Producer | Sonnet |
| Sound ([`sound.md`](../mods/setup-domains/skills/video-studio/roles/sound.md)) | music bed, beat map, SFX, mix | after the animatic passed | subagent of the Producer | Sonnet |
| Editor ([`editor.md`](../mods/setup-domains/skills/video-studio/roles/editor.md)) | capture, cut, captions, grade, encode | after the animatic and sound plan | a thread `Editor · <video>` | Sonnet |
| Motion ([`motion.md`](../mods/setup-domains/skills/video-studio/roles/motion.md)) | titles, end cards, kinetic text | when the cut needs graphics | subagent of the Editor | Sonnet |
| Critic ([`critic.md`](../mods/setup-domains/skills/video-studio/roles/critic.md)) | grades the animatic and the cut; made nothing it grades | on the animatic and on the cut | a fresh subagent of the Producer | Opus |

### Social (`social-team`)

Runs yskills' accounts; the loop and posting rules: [`social-team`](../mods/setup-domains/skills/social-team/SKILL.md); the order from idea to numbers, with the Film roles in it: [`pipeline.md`](../mods/setup-domains/skills/social-team/pipeline.md).

| Role and playbook | Job | Called when | Runs as | Model |
|---|---|---|---|---|
| Social Lead ([`lead.md`](../mods/setup-domains/skills/social-team/roles/lead.md)) | what goes out, when and why: backlog, plan, posting, briefs to the studio | the weekly routine, "work them out", "upload" | the routine; a thread `Social · <brand> week <n>` | Sonnet; Opus writes the weekly plan |
| Scout ([`scout.md`](../mods/setup-domains/skills/social-team/roles/scout.md)) | rising sounds, formats, hooks, competitors' best posts | the weekly routine, before a brief | subagent of the Lead | Haiku to read and watch; Sonnet to sum up |
| Community ([`community.md`](../mods/setup-domains/skills/social-team/roles/community.md)) | comments and DMs, follower gifts, leads | each comment or DM, a daily review | the Worker's webhook plus a daily subagent | Sonnet |
| Partnerships ([`deals.md`](../mods/setup-domains/skills/social-team/roles/deals.md)) | brand deals: media kit, outreach drafts, offers | a brand message, "find deals" | subagent; a thread `Deal · <brand> · <partner>` per real offer | Sonnet; Opus reads a contract |
| Hook Checker ([`hook-check.md`](../mods/setup-domains/skills/social-team/roles/hook-check.md)) | gate on the hook before filming and on the cut's first seconds | after the script, and on the cut before the Critic | fresh subagent of the Lead | Opus |
| Caption Writer ([`copy.md`](../mods/setup-domains/skills/social-team/roles/copy.md)) | description, hashtags, pinned question, cover text in his voice | on the final cut, before the Critic | subagent of the Lead | Sonnet |
| Publisher ([`publisher.md`](../mods/setup-domains/skills/social-team/roles/publisher.md)) | preflight, scheduling, read-back, `posts.md` row | "upload", the switch, a project account | subagent of the Lead | Sonnet |
| Analyst ([`analyst.md`](../mods/setup-domains/skills/social-team/roles/analyst.md)) | numbers per post at 24 h and 7 d, what to repeat or drop | the daily sweep (24 h and 7 d due), the weekly routine | subagent of the Lead | Sonnet |

### 3D parts (kits `game`, `story`)

The roles of a heading that names kits in backticks fit those kits only.

| Role and playbook | Job | Called when | Runs as | Model |
|---|---|---|---|---|
| Character TD ([`character-td.md`](../.claude/skills/operator/roles/character-td.md)) | body, face, hair, eyes, garments on the one base; every download from inbox to lib (`asset-intake`, `garment-fit`, `texture-recolour`); runs the check scripts, hands numbers and sheets to the gate | a body, face, hair, garment or download job on `game` or `story`, after cast sheet and look lock | a thread `Character TD · <asset>` | Sonnet; Opus judges fit images |

### Story (`storyteller`)

The Story team (Director, Planner, Writers, Editor, Continuity, Narrative Designer, Copywriter,
Localiser) and its models: [`07-story-team.md`](../mods/setup-domains/skills/storyteller/references/07-story-team.md).
Its Opus rows are the story's taste roles under the Opus rule; everything else follows the tiers here.

| Role and playbook | Job | Called when | Runs as | Model |
|---|---|---|---|---|
| Story Writer ([`story-writer.md`](../.claude/skills/operator/roles/story-writer.md)) | one chapter or storylet as beat JSON in the plan's preset, one chapter per PR; fixes the failing beat ids the Story Editor sends back | the chapter plan and cast sheets exist, kit `story` | a thread `Story Writer · <chapter>` | Sonnet; Opus for finales |
| Story Editor ([`story-editor.md`](../.claude/skills/operator/roles/story-editor.md)) | the rubric, three runs, failing beat ids back to the writer; Sie/du and who-knows-what continuity; made nothing it grades | after a Story Writer draft, in a fresh thread | a thread `Story Editor · <chapter>` | Opus |

Merged on 2026-10-26, so nobody looks for them: Librarian (finding what exists is the Researcher's
step 2; keeping lessons is the gate's lessons step), a plan Critic (the grill and the stress test
attack the plan; the Tester grades the work), Architect as a role (the Planner owns architecture; the `architect` agent stays as its helper on the laptop).

## Kits

One row per kind of task (Spawn rule 1: the task picks the row, the project's kind is only the
default). Read that row; load nothing else until a job names it. The team list is for size L; S and
M take the Sizes table.

| Kind | Read first | Team at size L, in order | Skipped | Steps |
|---|---|---|---|---|
| `site` | [`scaffold`](../.claude/skills/scaffold/SKILL.md), [`publish`](../mods/setup-skills/skills/publish/SKILL.md), [`roles/designer.md`](../.claude/skills/operator/roles/designer.md), [`roles/content-designer.md`](../.claude/skills/operator/roles/content-designer.md), [`legal`](../mods/setup-skills/skills/legal/SKILL.md), [`sell`](../mods/setup-skills/skills/sell/SKILL.md) (money path), [`roles/analytics.md`](../.claude/skills/operator/roles/analytics.md), [`USING.md`](USING.md) | Planner, Researcher, Designer (Content Designer), Analytics, Programmer, Tester; Legal at launch | Game Designer, Audio, Playtester, Animator | 1 to 9 |
| `app` | the `site` files, the built-in `/security-review` | the `site` team plus Security | Game Designer, Audio, Playtester, Animator | 1 to 9 |
| `game` | [`game-pipeline.md`](game-pipeline.md) (only story games with renders), [`game-3d`](../mods/setup-domains/skills/game-3d/SKILL.md), [`game-ux`](../mods/setup-domains/skills/game-ux/SKILL.md) (controls baseline in its `refs/`), [`game-study`](../mods/setup-domains/skills/game-study/SKILL.md) (the working reference to open before a system is built), [`real-map-overworld`](../mods/setup-domains/skills/game-3d/refs/real-map-overworld.md) (a real-place map), [`roles/designer.md`](../.claude/skills/operator/roles/designer.md) (Art direction first), [`roles/game-designer.md`](../.claude/skills/operator/roles/game-designer.md), [`roles/audio.md`](../.claude/skills/operator/roles/audio.md), [`roles/analytics.md`](../.claude/skills/operator/roles/analytics.md), [`roles/playtester.md`](../.claude/skills/operator/roles/playtester.md), [`checklists.md`](../.claude/skills/operator/checklists.md) (gate Topics), [`store-publish`](../mods/setup-domains/skills/store-publish/SKILL.md) (only Google Play; the CrazyGames checklist is `game-3d` section 5a) | Researcher, Planner, Game Designer (Audio), Designer, Character TD, Animator (3D scenes and clips), Analytics, Programmer, Playtester, Tester; Security (`red-team` on the last PR) and Legal at launch | Content Designer (unless the game has a lot of text), Marketer before the first playable | 1 to 9 |
| `video` | [`video-studio`](../mods/setup-domains/skills/video-studio/SKILL.md), its [`learnings.md`](../mods/setup-domains/skills/video-studio/learnings.md) and [`formats.md`](../mods/setup-domains/skills/video-studio/formats.md), [`media-editing`](../mods/setup-domains/skills/media-editing/SKILL.md) | Researcher, then the Film team | Programmer, scaffold, launch, grow | 1, 2, 9, then the `video-studio` pipeline |
| `social` | [`social-team`](../mods/setup-domains/skills/social-team/SKILL.md), its [`learnings.md`](../mods/setup-domains/skills/social-team/learnings.md), [`market`](../mods/setup-skills/skills/market/SKILL.md) §4 and §6, [`watch`](../mods/setup-skills/skills/watch/SKILL.md) (a video link) | the Social team; "work them out" starts the Social Lead | Programmer, scaffold, launch | 1, 9, then the `social-team` pipeline |
| `story` (Ren'Py) | [`renpy.md`](renpy.md), [`game-pipeline.md`](game-pipeline.md), [`two-figure-scenes.md`](two-figure-scenes.md), [`character-workflow.md`](character-workflow.md), [`storyteller`](../mods/setup-domains/skills/storyteller/SKILL.md) | Planner, Researcher, Story Writer, Story Editor, Planner + Designer per chapter ([`game-pipeline.md`](game-pipeline.md)), Character TD, Animator for scene clips, Programmer for Ren'Py, Tester; Legal at release | Game Designer, Audio, Analytics, Security, Marketer | 1 to 7 and 9 |
| `setup` (claude-setup) | [`CLAUDE.md`](../CLAUDE.md), [`MAP.md`](MAP.md), this file, [`WORKFLOW.md`](WORKFLOW.md) | Planner (size M and L), Researcher (subagent), Programmer, the gate with its Reviewer | Designer, Animator, Marketer, Legal, `sell`, launch, grow | 1 to 3 by size, 5, 6, 9 |
| `repo` (private, no Worker) | the row of the kind its content says; default `site` | that kind's team | that kind's list | that kind's steps |

A new site or app, even small, still gets the Designer pass before the build styles anything. Every
non-trivial change in any kit, `setup` included, starts with research, a placement check and a short plan
(`operator` SKILL.md, Plan first). Research asked for (SOTA, best practice): a Researcher subagent or thread, named on the brief's `Researcher:` line (without one the thread asks for it). A kind not in the table is sized as `site`. Several ideas in one message become one chain each; chains that
share no file run at once, the rest queue in `PROGRESS.md`. The `Done:` line ends with one short
line per role saying what it found or checked, and the skills actually used (`briefs.md`, Skills).

### A level

Kit `game` (yskills 2026-11-15: the airport went to build with no teardown, no level plan and no design proposals). Every new level, and a rework that changes how one plays or looks (camera, layout), runs pipeline steps 2 to 5 for that level, in this order: 1. Researcher: one page on the real place (`roles/game-designer.md`, A game about a real place) and a teardown of three shipped games with this kind of level (first 60 s, layout, camera, Copy / Skip). 2. Planner: the level plan from that page. 3. Game Designer: an inspo sheet and two or three concrete proposals, each naming the research line it comes from; yskills picks. 4. Programmer builds the pick in grey first: a level's art pass starts only after its greybox gate passes, and a layout change after art goes back through grey ([`game-3d/refs/greybox.md`](../mods/setup-domains/skills/game-3d/refs/greybox.md), yskills 2026-11-24) [advisory]. A new system the player sees in a level (people, vehicles, crowd, camera, weather) is a rework too (yskills 2026-11-30, #818: traffic and crowd went to lone Programmers). Each game-kit builder or designer brief carries `Level: research <page> · plan <file> · design <file>` up to its own step (files or links), or `Level: n/a <why>`; at size M or L the n/a says `no play or look change`, and its `Skills:` line names `game-3d`, `game-ux` and `game-study`; the brief check refuses or fills it otherwise. [guard: test scripts/brief-fields.test.mjs]

## Reuse rule

yskills 2026-11-12, role threads "like a real team"; research
[`research/2026-11-12-persistent-role-threads-sota.md`](research/2026-11-12-persistent-role-threads-sota.md), verdict partly, yskills chose per plan or PR. A role thread
serves one plan or PR and gets that plan's follow-up work (revise, fix within the same PR, the next part of a plan for a Planner, Designer or Animator) by `message_thread`, not a new start; a thread that posted its `Done:` is resolved and not reused, one that waits on review or yskills is; its
memory is its files (`PLAN.md`, `PROGRESS.md`), and after a compaction it re-reads its role card and brief.
Always fresh: the L gate `Tester`, every reviewer (an `Agent` subagent anyway), a new plan or PR, a thread idle over 1 h (`docs/WORKFLOW.md`, Handoff triggers) or with
a long history, because a long context degrades and a woken thread re-pays its cache. A second thread of a writer role
only for a parallel slice on other files (max three Programmers) and a second reader only for a parallel read job;
it closes at its `Done:`. Work goes to the thread whose title role matches; a job no role fits becomes a new
Roster row (a PR), never another role's job. Before every `start_thread` the coordinator relists its board; an
open thread of that role means `message_thread`, or the brief says `Reuse: none (<why>)`. [guard: hook
global/team-guard.mjs]. Not adopted from the proposal: nine standing threads per project (no source supports a
thread as long memory) and "waiting costs no tokens" (unproven; an idle thread rewrites its cache after 5 min).

## Who checks

Only the gate and yskills judge work, from fixed analysis scripts and their numbers, then the look. Every other role runs its brief and the script its playbook names; it gives no verdict on images, content or quality, its own or another's, and adds no check. A builder iterates on its own previews and scores itself against the gate's rubric; a self-score of 4.8 or more is its ticket to the gate, not a verdict. [guard: hook global/rule-guard.mjs]

| Role | Decides alone | Never (hands to) |
|---|---|---|
| Project Manager | what starts and in which order; relays; that a file or link exists | plans, builds, judges, reads what it shows |
| Planner | the plan, once (grill, stress test); a gated plan's change returns as `Plan change:` | builds, judges |
| Researcher | sources, as read | judges built work |
| Archivist | what the gate passed, documented | reviews |
| Designer | direction, drafts for his vote | judges a UI PR (`design-critic`) |
| Content Designer, Game Designer, Audio, Sound Designer, Analytics, Marketer | their part; reversible details in one line | re-plans; checks it (gate) |
| Animator, Character TD | method, own previews, self-score 4.8, fixed check script; reversible details in one line | re-plans; a verdict (pre-gate file, strip or sheets, numbers go to the gate) |
| Story Writer | text, lint; reversible details in one line | re-plans; grades it (Story Editor) |
| Programmer | how to build, every reversible detail of its item in one line; tests | re-plans; judges the look (gate) |
| Producer, Writer, Director, Sound, Editor, Motion, Social Lead, Scout, Community, Partnerships, Caption Writer, Publisher, Analyst | their part; reversible details in one line | re-plan; grade (Critic, Hook Checker) |
| Tester, Reviewer, Security, Playtester, Legal, Evaluator, Critic, Hook Checker, Story Editor | pass or fail (Legal: on the preview): the gate | build |

## Models for tasks that are not a role

| Task | Model | Effort |
|---|---|---|
| Reading jobs (files, PRs, logs, one web page), `watch` on a video, CI polls | Haiku | low; prompt under 100k |
| Doc updates, status rows, lint fixes | Haiku | low |
| Handoff writing | Haiku or the thread itself | low; never a new Opus call |
| Figure and scene pipeline | Sonnet renders and crops; Opus diagnoses once | medium; Fable never |
| Video and media edits, store and deploy workflows | Sonnet | medium |
| Evaluator, variant comparison | Opus | medium |

Fixed rules: effort medium is the default; high or xhigh only where listed; max never unless yskills asks.
Never switch a running thread's model (the cache is rewritten once, about $1 at 110k). Haiku reading
jobs stay under 100k of prompt, because its price doubles above that. Thread starts pass the full
ids; `Agent` calls and agent files use the aliases `fable`, `opus`, `sonnet`, `haiku`.
`scripts/check.mjs` fails when a role playbook is missing from the roster or a row has no model.

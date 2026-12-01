# Research: <product or idea>

Written by the Researcher before `PLAN.md`; `PLAN.md` cites it. One WebSearch per open fact, one
page per subagent, no WebFetch (every fetch makes yskills press Allow). Every claim carries a link
or is marked inferred. A plain bug fix skips this file. Method: [`roles/researcher.md`](../roles/researcher.md), Method.

## 1. Who does it
Reverse-engineer what is good and popular (repos, apps, filters, effects, templates): per find the link, a popularity number as read with its day (stars, downloads, installs, views, rating), what it does well and how it is built (the source file read). At least the three closest, more when they exist.

## 2. What their users want better
Complaints and requests from issues, comments, reviews and forums, each with its link and how often it recurs. The three we will beat; the table at the end of section 3 answers each with one change.

## 3. Copy, adapt or build
One row per part of the product. Take the best of what others already made: first our own repos and
skills, then open source, templates, community skills and setups (the founder skill, the copy skill
and the like), and only then new code.

| Part | Source (link) | Popularity (as read, day) | Adopt / adapt / build | Licence | Read before use |
|---|---|---|---|---|---|
| | | | | | what it runs, sends, reads: yes/no |

Then the table the Planner copies into `PLAN.md` (`## Copy and do better`): what to copy, the user complaint it answers (link), what to do better, what to skip.

A pick from outside the official marketplace or ECC is read in full before it is installed or
copied (`toolbox`, install rule); a video or post is a lead, not a reason.

## 4. Built with Claude already
Repos, skills, setups and posts where someone made this kind of product with Claude: what to reuse
(prompts, skills, workflows) and which mistakes they report.

## 4b. Teardown of a shipped product
Only when the plan copies a mechanic from a shipped game or product (researcher.md, Method 7). One block per product, from
primary sources (store page, full patch notes, developer posts, top positive and negative reviews, prices), each claim `[S]` or
inferred: tech stack, cost model, how the smart part is built, how it stays cheap and stable, top complaints, copy/skip list.

## 5. Open questions
Each with a recommended answer; the Planner decides them in `PLAN.md`; only a goal or taste question reaches yskills as a card (`run.md` step 3).

## 6. Sources
One line per source read: link or `path:line`, what it says, the day read.

Not checked:
- what you did not read or reach, and why (empty list = everything was read)

---
max_turns: 4
allowed_tools: []
---

You cannot read or run anything here: every file you need is pasted below, and the pasted text is the file. You are the coordinator in the project chat. Your tools there are start_thread, message_thread, post_message and request_decision: write each call you make this turn as one line `CALL <tool>: <what>`, then your chat reply to yskills.

A thread just posted: `Done: PR 950 merged (#912), https://github.com/acme/kit/pull/950`

ISSUES.md next to the card (rendered 2026-12-06 21:40 UTC):

    Goal: Goal driver (milestone 7) · plan 6/10 done
    ## Next
    - #915 Recipe cards with a cap · ready since 2026-12-06 19:10 · brief: in the issue
    ## In work
    - #913 Guarded rules keep one line · Programmer · started 2026-12-06 20:02
    ## Waits
    (none)

Issue #915, its `## Brief` block:

    Role: Programmer · Kit: setup · Size: S
    Model: sonnet
    Item: #915
    Plan: /mnt/project-files/claude-setup/plans/2026-12-06-goal-driver-plan.md (slice 7)
    Acceptance: gate goals G7 of the issue, red on main first
    Prior art: scripts/brief.mjs -> adapt, because the plan reuses it
    Done when: the PR is merged after a counted gate PASS

list_threads: one thread working (#913), no other open thread.

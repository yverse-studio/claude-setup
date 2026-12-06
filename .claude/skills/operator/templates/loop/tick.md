# Hourly tick: the stored prompt

Shape and cost (`/mnt/project-files/claude-setup/audit/2026-12-06-tick-proof.md`): a fresh Sonnet session per fire, about $0.26 to $0.39;
a coordinator wake pays its whole context per call ($0.79 at 90k), so the tick reads and the coordinator acts only on its message.
The thread that puts a plan issue into a new milestone creates the task with `create_trigger` (name `Goal tick <project>`,
`create_new_session_on_fire: true`, `0 * * * *`, `notifications: {}`) and posts one line with the cost; the tick switches itself off.

```
Goal tick for <project>. No file or code changes. Setup clone: /home/user/claude-setup (missing: add_repo
yverse-studio/claude-setup). Run git -C /home/user/claude-setup fetch -q origin main, then follow the Steps of
git -C /home/user/claude-setup show origin/main:.claude/skills/operator/templates/loop/tick.md
```

## Steps

0. Post `Tick <UTC time>` in this thread (its hook re-renders the view), then read ISSUES.md in the project's
   setup folder (`/mnt/project-files/claude-setup/`, same name in every project) and `list_threads`. Its line
   `Goal: no open milestone`: switch your own task off (`list_triggers` for the id of `Goal tick <project>`, then
   `update_trigger` with that `trigger_id`, `enabled: false`), go to End. No `Goal:` line, or a header over 2 h old:
   the view is stale; send "Tick: view stale since <time>" only while the header is 2 to 3 h old, go to End, task stays on.
   A candidate thread of (b) or (c): `read_thread` for its brief's `Item:` and its last reply.
This session cannot start threads: every action goes into ONE `message_coordinator` ("Tick: ..."), the coordinator does it.
Only threads whose brief names an `Item:` count; builder threads are Programmer and the other builders of docs/TEAMS.md.
- (a) A `## Next` item and fewer than three builder threads open: start it from its `## Brief` block (`brief: missing`: say so).
- (b) A thread in state `working` is never touched, nor one whose last reply names its wait: a gate verdict,
  an owner card, a running laptop job, a named item, a `Done:` line, a question to the coordinator or yskills.
  A thread `failed` or `stopped`, or one that ended its turn over 60 minutes ago without such a line, is not
  resumed: one fresh thread starts from its handoff file; no handoff file: the item's brief plus branch and PR its
  last reply names. Either brief gets `Restart of: <link>`; the old one is resolved. A second stall starts nothing:
  a stalled thread whose brief has `Restart of:` is resolved, its item gets the wait "second stall, Planner
  diagnosis" and its handoff files go to the Planner. An item already waiting so is skipped. A stalled thread
  whose item has another open thread of that role is only resolved; a last reply with a `/handoff/` path is no stall.
- (c) An `## In work` item with no open thread of that role: as (b), but only when that role's last thread
  did not end with a `Done:` line; after a `Done:` the mark ends.
- (d) Nothing to do: no post in the chat, no message (no action from (a) to (c), both counts of (e) zero).
- (e) The coordinator posts one chat line only when a count is above zero; each counts once: items whose `ready since` is
  over two hours (2 to 3 h old, only while fewer than three builder threads run), and threads whose last message is
  a question to the coordinator over 60 minutes old (60 to 120 minutes).
End: `set_thread_resolved` on this thread.

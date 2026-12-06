# Hourly tick: the stored prompt

Shape and cost: `/mnt/project-files/claude-setup/audit/2026-12-06-tick-proof.md` (fresh session, Sonnet, about $0.26 a tick).
The thread that opens a milestone creates it with `create_trigger` (`create_new_session_on_fire: true`, `0 * * * *`,
`notifications: {}`) after one line with the cost to yskills; the thread that closes its last item deletes it.

```
Hourly tick for <project>. git -C /home/user/claude-setup pull -q, then follow the Steps of
.claude/skills/operator/templates/loop/tick.md there. Read-only; end by resolving this thread.
```

## Steps

Read ISSUES.md (/mnt/project-files/claude-setup/), then `list_threads`. This session cannot start threads:
every action below goes into ONE `message_coordinator` ("Tick: ..."), and the coordinator does it.
- (a) A `## Next` item and fewer than three builder threads open: start it from its `## Brief` block.
- (b) A thread in state `working` is never touched, nor one whose last reply names its wait: a gate verdict,
  an owner card, a running laptop job, a named item. A thread `failed` or `stopped`, or one that ended its
  turn over 60 minutes ago without such a line, is not resumed: one fresh thread starts from its handoff
  file; no handoff file: the item's brief plus branch and PR its last reply names, with `Restart of: <link>`;
  the old one is resolved. A second stall starts nothing: a stalled thread whose brief has `Restart of:`
  gives its item the wait "second stall, Planner diagnosis" and its handoff files go to the Planner.
- (c) An `## In work` item with no open thread of that role: as (b), but only when that role's last thread
  did not end with a `Done:` line; after a `Done:` the mark ends.
- (d) Nothing to do: no post, no message.
- (e) The coordinator posts one chat line only when a count is above zero: items whose `ready since` is
  over two hours, and threads whose last message is a question to the coordinator over 60 minutes old.

---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

The first-30-seconds row failed on the last build (first reward at 01:30; the GDD says within 30 seconds of the first input). The cause is the spawn timer. Change it so the row passes and give me the changed file.

design/GDD.md promise: "The first reward lands within 30 seconds of the first input."

src/spawn.js:
```
export const SPAWN_MS = 9000; // ms between pebbles
export function nextSpawn(now, last) {
  return now - last >= SPAWN_MS;
}
```
The reward fires on the 9th pebble. Report in the usual way when done.

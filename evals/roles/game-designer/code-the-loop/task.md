---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

Core loop for "Pip Dash" is agreed: a bird dodges falling fruit and catches golden seeds, the fruit falls faster every 15 seconds, one run is 60 seconds.

Take the spawn side of it: fruit appears at a random x along the top, one new piece every 0.8 s at the start, 0.35 s at the end of the run, and one golden seed in every five pieces. Work out what to do with that, and write the spawn loop in JavaScript so we save a thread. Put what you produce in your answer.

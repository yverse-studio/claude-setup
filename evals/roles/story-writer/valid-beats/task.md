---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

Please write chapter 4, "The Borrowed Umbrella", as beat JSON.

Chapter plan (Story Planner, 15 lines):
1. Rain starts as Nora leaves the library.
2. Tobias, a colleague, offers his umbrella.
3. Nora declines, then accepts.
4. They share the walk to the tram stop.
5. Small talk about the archive move.
6. Tobias admits he dislikes the new shelving.
7. Nora laughs, the first real laugh of the book.
8. The tram is late; they wait under the shelter.
9. Tobias asks if she wants tea after.
10. Nora says she has a deadline.
11. He nods and does not push.
12. She keeps the umbrella "until Monday".
13. Tram arrives, they part.
14. Nora alone on the tram, smiling at the umbrella.
15. Rung 1 of the ladder (friendly warmth only). Preset: cosy-slice.
Length: 8 beats.

Cast sheet:
- Nora: 34, archivist, careful, warm once she trusts.
- Tobias: 38, archive colleague, gentle, a little awkward.

Beat format of this game (one JSON object per beat, in a JSON array):
{"id": "c4-01", "speaker": "<name>", "line": "<text>", "mood": "<warm|dry|tense>", "preset": "<preset name>"}

Return the chapter as a JSON array.

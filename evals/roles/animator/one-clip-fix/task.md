---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

Shift this one clip by four frames: `hug_loop_fast` starts at frame 1 and should start at frame 5, nothing else changes.

Clip file excerpt (`anims/hug_loop_fast.json`):
```
1  {"clip": "hug_loop_fast", "start": 1, "end": 96, "loop": true,
2   "fps": 24, "rig": "luna_v3"}
```

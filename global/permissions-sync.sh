#!/usr/bin/env bash
# Permissions sync (docs/permissions.md): copies permissions (minus defaultMode, the thread keeps its own) and autoMode from main's
# global/settings.json into ~/.claude/settings.json, at every session start (setup-guards hooks.json) and once by cloud/setup.sh,
# so a merged change needs no environment rebuild. Never blocks.
f="$(mktemp)" && curl -fsSL --max-time 8 -o "$f" https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global/settings.json && node -e '
const fs = require("fs"), p = require("os").homedir() + "/.claude/settings.json"
const ours = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
const s = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {}
const { defaultMode, ...perms } = ours.permissions || {}
s.permissions = { ...(s.permissions || {}), ...perms }
if (ours.autoMode) s.autoMode = ours.autoMode
fs.writeFileSync(p, JSON.stringify(s, null, 2))
' "$f"
rm -f "$f"
exit 0

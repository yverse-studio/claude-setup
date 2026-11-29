#!/usr/bin/env bash
# SessionStart hook (#801): pull the claude-setup-mods plugins (setup-skills, setup-domains) to main, so a thread of
# any project runs on today's skill text, not on the copy from the last environment cache build (up to ~7 days old).
# Measured 2026-11-29 with `claude -p`: an update in this hook reaches the same session's skills; the whole update
# took ~4.7 s, the up-to-date check alone well under 1 s. Never blocks: any failure prints one line and exits 0.
REPO="https://github.com/yverse-studio/claude-setup.git"
FILE="$HOME/.claude/plugins/installed_plugins.json"
# Step caps (measured: 3.3 s clone, 0.7 s per update), so a hung network costs at most 3 + 8 + 4 + 4 = 19 s once.
CLONE="${CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT:-8}" STEP="${CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT:-4}"
# Up to date already (both plugins at main's commit): nothing to do.
head="$(timeout 3 git ls-remote "$REPO" refs/heads/main 2>/dev/null | cut -c1-40)"
if [ -z "$head" ]; then echo "claude-setup: plugin refresh skipped (main not reachable); setup skills may be up to a week old"; exit 0; fi
if [ -f "$FILE" ] && [ "$(grep -c "\"gitCommitSha\": \"$head\"" "$FILE")" -ge 2 ]; then exit 0; fi
fail=""
timeout "$CLONE" claude plugin marketplace update claude-setup-mods >/dev/null 2>&1 || fail="marketplace update"
for p in setup-skills setup-domains; do
  timeout "$STEP" claude plugin update "$p@claude-setup-mods" >/dev/null 2>&1 || fail="${fail:+$fail, }update $p"
done
[ -n "$fail" ] && echo "claude-setup: plugin refresh failed ($fail); setup skills may be up to a week old"
exit 0

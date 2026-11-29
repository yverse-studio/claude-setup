#!/usr/bin/env bash
# SessionStart hook (#801): pull the claude-setup-mods plugins (setup-skills, setup-domains) to main, so a thread of
# any project runs on today's skill text, not on the copy from the last environment cache build (up to ~7 days old).
# Measured 2026-11-29 with `claude -p` in a claude-setup container: an update in this hook reaches the same session's
# skills; the whole update took ~4.7 s, the up-to-date check alone well under 1 s. Never blocks: any failure prints
# one line and exits 0.
REPO="https://github.com/yverse-studio/claude-setup.git"
FILE="$HOME/.claude/plugins/installed_plugins.json"
# Step caps (measured: 3.3 s clone, 0.7 s per update). Every thread start from the same cache snapshot pays them again
# until the next cache build: ~5 s when main moved, at most 3 + 8 + 4 + 4 = 19 s on a hung network, 23 s when a step also ignores TERM (`-k 1` each; hook timeout 25 s).
CLONE="${CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT:-8}" STEP="${CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT:-4}"
# The commit each of our two plugins is at, or "missing"; any other entry in the file does not count.
state="$(node -e '
let j = {}; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } catch {}
const at = (n) => [...new Set((j.plugins?.[n + "@claude-setup-mods"] || []).map((e) => e.gitCommitSha || "?"))]
const all = [at("setup-skills"), at("setup-domains")]
console.log(all.some((a) => !a.length) ? "missing" : all.flat().join(" "))
' "$FILE" 2>/dev/null)"
if [ -z "$state" ] || [ "$state" = "missing" ]; then
  echo "claude-setup: setup-skills / setup-domains are not installed in this environment (cloud/setup.sh installs them at the cache build); no refresh"; exit 0
fi
head="$(timeout -k 1 3 git ls-remote "$REPO" refs/heads/main 2>/dev/null | cut -c1-40)"
if [ -z "$head" ]; then echo "claude-setup: plugin refresh skipped (main not reachable); setup skills may be up to a week old"; exit 0; fi
# Up to date already (every recorded copy of both plugins at main's commit): nothing to do.
if [ "$(printf '%s\n' $state | sort -u)" = "$head" ]; then exit 0; fi
fail=""
timeout -k 1 "$CLONE" claude plugin marketplace update claude-setup-mods >/dev/null 2>&1 || fail="marketplace update"
for p in setup-skills setup-domains; do
  timeout -k 1 "$STEP" claude plugin update "$p@claude-setup-mods" >/dev/null 2>&1 || fail="${fail:+$fail, }update $p"
done
[ -n "$fail" ] && echo "claude-setup: plugin refresh failed ($fail); setup skills may be up to a week old"
exit 0

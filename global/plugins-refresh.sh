#!/usr/bin/env bash
# SessionStart hook (#801): pull the claude-setup-mods plugins (setup-skills, setup-domains, and setup-guards where it is installed)
# to main, so a thread of any project runs on today's skills and guards, not on the copy from the last environment cache build
# (up to ~7 days old). #880: setup-guards' hooks/hooks.json registers this script; an update here reaches the same session's hooks
# (probe 2026-12-06: CLAUDE_PLUGIN_ROOT and new hook entries follow the update), and after() mirrors its guards into ~/.claude/claude-setup.
# Measured 2026-11-29 with `claude -p` in a claude-setup container: an update in this hook reaches the same session's
# skills; the whole update took ~4.7 s, the up-to-date check alone well under 1 s. Never blocks: any failure prints
# one line and exits 0.
REPO="https://github.com/yverse-studio/claude-setup.git"
FILE="$HOME/.claude/plugins/installed_plugins.json"
# Step caps (measured: 3.3 s clone, 0.7 s per update). Every thread start from the same cache snapshot pays them again
# until the next cache build: ~5 s when main moved, at most 3 + 8 + 4 + 4 = 19 s on a hung network (hook timeout 25 s).
CLONE="${CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT:-8}" STEP="${CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT:-4}"
# #750: copy the repo's named agents to ~/.claude/agents once the plugins are in place (cheap, so also when current); a missing script does nothing.
# #810: then set the project copy of every skill the installed plugins ship to "off" (skill-overrides.mjs, written by cloud/setup.sh),
# so the overrides follow the plugin at every start; a skill no longer shipped gets its entry taken back. Names come from the
# installPath of each of our two plugins as recorded now (after an update), a dir with a SKILL.md under its skills/.
after() {
  # #880 first: the guards the hooks run, as one set from setup-guards' recorded installPath (after an update, the new one).
  local guards
  guards="$(node -e '
let j = {}; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } catch {}
const p = (j.plugins?.["setup-guards@claude-setup-mods"] || []).map((e) => e.installPath).filter((x) => typeof x === "string" && require("path").isAbsolute(x)).pop()
console.log(p || "")
' "$FILE" 2>/dev/null)"
  [ -n "$guards" ] && [ -f "$guards/team-guard.mjs" ] && node "$guards/team-guard.mjs" mirror "$guards"
  [ -f "$HOME/.claude/claude-setup/agents-sync.sh" ] && bash "$HOME/.claude/claude-setup/agents-sync.sh"
  [ -f "$HOME/.claude/claude-setup/skill-overrides.mjs" ] || return 0
  local names
  names="$(node -e '
const fs = require("fs"), path = require("path")
let j = {}; try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")) } catch {}
const out = new Set()
for (const n of ["setup-skills", "setup-domains"]) for (const e of j.plugins?.[n + "@claude-setup-mods"] || []) {
  if (typeof e.installPath !== "string" || !path.isAbsolute(e.installPath)) continue // never a path relative to the project dir
  const d = path.join(e.installPath, "skills")
  let ls = []; try { ls = fs.readdirSync(d) } catch {}
  for (const s of ls) if (/^[\w-]+$/.test(s) && fs.existsSync(path.join(d, s, "SKILL.md"))) out.add(s)
}
console.log([...out].sort().join(" "))
' "$FILE" 2>/dev/null)" || return 0
  # shellcheck disable=SC2086
  node "$HOME/.claude/claude-setup/skill-overrides.mjs" $names || echo "claude-setup: could not write skillOverrides"
}
# The commit each of our plugins is at, or "missing" when a skill plugin is absent; setup-guards counts only where installed.
state="$(node -e '
let j = {}; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } catch {}
const at = (n) => [...new Set((j.plugins?.[n + "@claude-setup-mods"] || []).map((e) => e.gitCommitSha || "?"))]
const all = [at("setup-skills"), at("setup-domains")]
console.log(all.some((a) => !a.length) ? "missing" : [...all, at("setup-guards")].flat().join(" "))
' "$FILE" 2>/dev/null)"
guarded="$(grep -c '"setup-guards@claude-setup-mods"' "$FILE" 2>/dev/null)"
if [ -z "$state" ] || [ "$state" = "missing" ]; then
  echo "claude-setup: setup-skills / setup-domains are not installed in this environment (cloud/setup.sh installs them at the cache build); no refresh"; exit 0
fi
head="$(timeout -k 1 3 git ls-remote "$REPO" refs/heads/main 2>/dev/null | cut -c1-40)"
if [ -z "$head" ]; then echo "claude-setup: plugin refresh skipped (main not reachable); setup skills may be up to a week old"; after; exit 0; fi
# Up to date already (every recorded copy of both plugins at main's commit): nothing to do.
if [ "$(printf '%s\n' $state | sort -u)" = "$head" ]; then after; exit 0; fi
fail=""
timeout -k 1 "$CLONE" claude plugin marketplace update claude-setup-mods >/dev/null 2>&1 || fail="marketplace update"
plugins="setup-skills setup-domains"; [ "${guarded:-0}" -gt 0 ] && plugins="$plugins setup-guards"
for p in $plugins; do
  timeout -k 1 "$STEP" claude plugin update "$p@claude-setup-mods" >/dev/null 2>&1 || fail="${fail:+$fail, }update $p"
done
[ -n "$fail" ] && echo "claude-setup: plugin refresh failed ($fail); setup skills may be up to a week old"
after
exit 0

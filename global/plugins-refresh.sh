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
# until the next cache build: ~5 s when main moved, at most 3 + 8 + 3 x 4 = 23 s on a hung network, then the mirror (hook timeout 25 s).
CLONE="${CLAUDE_SETUP_PLUGIN_CLONE_TIMEOUT:-8}" STEP="${CLAUDE_SETUP_PLUGIN_STEP_TIMEOUT:-4}"
# #750: copy the repo's named agents to ~/.claude/agents once the plugins are in place (cheap, so also when current); a missing script does nothing.
# #881: each own skill has one home (mods/<plugin>/skills), so nothing is switched off any more. A container from an older cache still
# holds the "off" entries the retired skill-overrides.mjs wrote (its names in claude-setup/skill-overrides.json): take back each one
# still "off", then drop the list. A name a person set was never in that list and stays. Remove this step once no cache predates #881.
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
  rm -f "$HOME/.claude/claude-setup/skill-overrides.mjs" # the retired script an older mirror left
  [ -f "$HOME/.claude/claude-setup/skill-overrides.json" ] || return 0
  node -e '
const fs = require("fs"), path = require("path"), home = require("os").homedir()
const owned = path.join(home, ".claude", "claude-setup", "skill-overrides.json"), file = path.join(home, ".claude", "settings.json")
let names = null; try { names = JSON.parse(fs.readFileSync(owned, "utf8")) } catch {} // a list that does not parse is dropped below
const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
const o = s?.skillOverrides
if (Array.isArray(names) && o && typeof o === "object") {
  const back = names.filter((n) => o[n] === "off")
  for (const n of back) delete o[n]
  if (!Object.keys(o).length) delete s.skillOverrides
  if (back.length) { // write through a symlink and keep the mode
    const real = fs.realpathSync(file), t = real + "." + process.pid + ".tmp"
    fs.writeFileSync(t, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.chmodSync(t, fs.statSync(real).mode & 0o777); fs.renameSync(t, real)
  }
}
fs.rmSync(owned)
' 2>/dev/null || echo "claude-setup: old skillOverrides not taken back"
}
# The plugins of ours that are installed, each at its commit. The guards do not depend on the skill plugins (gate round 1, point 3).
plugins="$(node -e '
let j = {}; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } catch {}
const at = (n) => [...new Set((j.plugins?.[n + "@claude-setup-mods"] || []).map((e) => e.gitCommitSha || "?"))]
const skills = at("setup-skills").length && at("setup-domains").length ? ["setup-skills", "setup-domains"] : []
const ours = [...skills, ...(at("setup-guards").length ? ["setup-guards"] : [])]
console.log(ours.join(" ") + "|" + ours.flatMap(at).join(" "))
' "$FILE" 2>/dev/null)"
state="${plugins#*|}" plugins="${plugins%%|*}"
case " $plugins " in *" setup-skills "*) ;; *) echo "claude-setup: setup-skills / setup-domains are not installed in this environment (cloud/setup.sh installs them at the cache build); no skill refresh" ;; esac
[ -n "$plugins" ] || exit 0
head="$(timeout -k 1 3 git ls-remote "$REPO" refs/heads/main 2>/dev/null | cut -c1-40)"
if [ -z "$head" ]; then echo "claude-setup: plugin refresh skipped (main not reachable); setup skills may be up to a week old"; after; exit 0; fi
# Up to date already (every recorded copy of our plugins at main's commit): nothing to do.
if [ "$(printf '%s\n' $state | sort -u)" = "$head" ]; then after; exit 0; fi
fail=""
timeout -k 1 "$CLONE" claude plugin marketplace update claude-setup-mods >/dev/null 2>&1 || fail="marketplace update"
for p in $plugins; do
  timeout -k 1 "$STEP" claude plugin update "$p@claude-setup-mods" >/dev/null 2>&1 || fail="${fail:+$fail, }update $p"
done
[ -n "$fail" ] && echo "claude-setup: plugin refresh failed ($fail); setup skills may be up to a week old"
after
exit 0

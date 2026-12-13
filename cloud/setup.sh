#!/usr/bin/env bash
# Setup script for Claude cloud environments (project threads).
# cloud/bootstrap.sh (pasted once into Project settings > Cloud environment > Setup script) runs it. It installs the global
# plugins from config/plugins.json at user scope (minus those marked "cloud": false), so they load in every thread, whichever
# repo the thread runs in. scripts/check.mjs fails if this list drifts from config/plugins.json.
set -u

claude plugin marketplace add anthropics/claude-plugins-official || echo "claude-setup: marketplace anthropics/claude-plugins-official failed"
for id in \
  frontend-design@claude-plugins-official \
  security-guidance@claude-plugins-official \
  playwright@claude-plugins-official \
  commit-commands@claude-plugins-official
do
  claude plugin install "$id" --scope user || echo "claude-setup: could not install $id"
done
# Our own cross-project skills (mods/setup-skills: core; mods/setup-domains: games, video, social, stores). Repo .claude/skills/ do load in a thread of that repo (40 listed in a
# claude-setup thread, audit/2026-11-22-token-sota-audit.md) but not in other projects' threads; a user-scope plugin loads in all. The marketplace is claude-setup itself, a private repo:
# if the setup script has no GitHub access, this step fails loudly and the rest still runs.
# #881: the own skills live only in mods/<plugin>/skills (no copy in .claude/skills), so every thread lists each once, as setup-skills:<name>.
# #880: the guards and their hooks are the third plugin, setup-guards (global/ of claude-setup, hooks in global/hooks/hooks.json).
GUARDS_OK=0
if claude plugin marketplace add yverse-studio/claude-setup; then
  claude plugin install setup-skills@claude-setup-mods --scope user || echo "claude-setup: could not install setup-skills@claude-setup-mods"
  claude plugin install setup-domains@claude-setup-mods --scope user || echo "claude-setup: could not install setup-domains@claude-setup-mods"
  claude plugin install setup-guards@claude-setup-mods --scope user && GUARDS_OK=1 || echo "claude-setup: could not install setup-guards@claude-setup-mods"
else
  echo "claude-setup: could not add marketplace yverse-studio/claude-setup or install setup-skills / setup-domains (private repo, no access at setup time?)"
fi
# A cache from an older image holds an old copy (2026-11-12: only `publish`, no design skills): pull the current one.
{ claude plugin marketplace update claude-setup-mods \
  && claude plugin update setup-skills@claude-setup-mods \
  && claude plugin update setup-domains@claude-setup-mods \
  && { [ "$GUARDS_OK" = 0 ] || claude plugin update setup-guards@claude-setup-mods; }; } \
  || echo "claude-setup: could not update claude-setup-mods plugins (a stale cache stays)"
# Retired plugins (config/plugins.json "retired") and superpowers (now per project) load their skill listing into every session: remove
# them when an older copy of this script left them behind.
for id in superpowers code-review chrome-devtools-mcp code-simplifier feature-dev claude-md-management claude-code-setup; do
  claude plugin uninstall "$id@claude-plugins-official" --scope user >/dev/null 2>&1 || true
done

# #880: the hooks of setup-guards run the copy in ~/.claude/claude-setup (the gate CLI, the git pre-push hook and the boot files live
# beside it). Mirror the installed plugin there as one set; plugins-refresh.sh does the same at every thread start, after its update.
CS="$HOME/.claude/claude-setup"
mkdir -p "$CS"
GUARDS="$(node -e '
let j = {}; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } catch {}
console.log((j.plugins?.["setup-guards@claude-setup-mods"] || []).map((e) => e.installPath).filter(Boolean).pop() || "")
' "$HOME/.claude/plugins/installed_plugins.json" 2>/dev/null)"
MIRROR_OK=0 FALLBACK=""
if [ -n "$GUARDS" ] && node "$GUARDS/team-guard.mjs" mirror "$GUARDS"; then MIRROR_OK=1; else
  # Gate round 1, point 2: no plugin (no GitHub access for the CLI, a failed install) must not mean no guards. Fetch main's global/
  # by plain HTTPS, install it as one vetted set (the same mirror), and write its hooks.json entries into settings.json instead. Paths go in
  # by env, not argv: team-guard runs its CLI when argv[1] names it.
  # team-guard's start then keeps the set at main (its download runs where setup-guards is not installed).
  T="$(mktemp -d)" RAW="https://raw.githubusercontent.com/yverse-studio/claude-setup/main/global"
  get() { mkdir -p "$(dirname "$T/$1")" && curl -fsSL --retry 2 --max-time 20 -o "$T/$1" "$RAW/$1"; }
  if get team-guard.mjs && LIST="$(TG="$T/team-guard.mjs" node --input-type=module -e 'const t = await import(process.env.TG); console.log([...t.MIRROR_FILES, "hooks/hooks.json", "plugins-refresh.sh", "permissions-sync.sh"].join(" "))')" \
    && { ok=1; for f in $LIST; do get "$f" || { ok=0; break; }; done; [ "$ok" = 1 ]; } && [ -s "$T/hooks/hooks.json" ] \
    && TG="$T/team-guard.mjs" T="$T" CS="$CS" node --input-type=module -e 'const t = await import(process.env.TG); process.exit(t.mirror(process.env.CS, process.env.T) ? 0 : 1)' \
    && cp "$T/plugins-refresh.sh" "$T/permissions-sync.sh" "$CS/"; then
    # Gate round 2: where setup-guards is installed with its hooks.json (only its mirror failed), that file is live and runs this copy, so
    # settings.json gets no second set; a missing plugin or a recorded root without hooks.json gets the entries.
    if [ -n "$GUARDS" ] && [ -s "$GUARDS/hooks/hooks.json" ]; then
      echo "claude-setup: setup-guards is installed but did not mirror; the guards came from main by HTTPS and its hooks run them"
    else
      FALLBACK="$T/hooks/hooks.json"
      echo "claude-setup: setup-guards did not install; the guards came from main by HTTPS and their hooks go into settings.json"
    fi
    MIRROR_OK=1 GUARDS="$CS"
  else
    echo "claude-setup: NO GUARDS: setup-guards did not install or mirror and main's global/ could not be fetched, so no claude-setup hook runs in this environment (tell the coordinator)"
  fi
fi

# Meant to give built-in subagents Sonnet instead of the parent's model; in a claude.ai project thread it did not (tested
# 2026-10-26), so the team guard makes every Agent call name its `model`. Kept for plain sessions. Same key as global/settings.json.
# #880: the hooks now come from setup-guards' hooks.json, so the entries an older copy of this script wrote into settings.json go
# (they would run every guard twice); a hook of the person's own stays. Only once the plugin is mirrored: without it the old
# entries (and the files a previous image left) are the only guards there are, so they stay (fail closed).
MIRROR_OK="$MIRROR_OK" FALLBACK="$FALLBACK" CS="$CS" node -e '
const fs = require("fs"), p = require("os").homedir() + "/.claude/settings.json"
let s = {}; if (fs.existsSync(p)) s = JSON.parse(fs.readFileSync(p, "utf8"))
s.env = { ...(s.env || {}), CLAUDE_CODE_SUBAGENT_MODEL: "sonnet" }
const ours = /\/\.claude\/claude-setup\/((context|compact|attempt|team|rule)-guard\.mjs|team-brief\.mjs|permissions-sync\.sh|plugins-refresh\.sh)"/
if (process.env.MIRROR_OK === "1") for (const [event, list] of Object.entries(s.hooks || {})) {
  const kept = (list || []).filter((h) => !(h.hooks || []).some((c) => ours.test(String(c.command))))
  if (kept.length) s.hooks[event] = kept; else delete s.hooks[event]
}
// the fallback: the entries of hooks.json, with the installed copy as the plugin root
if (process.env.FALLBACK) for (const [event, list] of Object.entries(JSON.parse(fs.readFileSync(process.env.FALLBACK, "utf8")).hooks)) {
  s.hooks = s.hooks || {}
  s.hooks[event] = [...(s.hooks[event] || []), ...JSON.parse(JSON.stringify(list).replaceAll("${CLAUDE_PLUGIN_ROOT}", process.env.CS))]
}
fs.mkdirSync(require("path").dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(s, null, 2))
' || echo "claude-setup: could not set CLAUDE_CODE_SUBAGENT_MODEL or drop the old hook entries"

# The git pre-push hook (mirrored above): every yverse-studio repo with scripts/pre-pr.mjs runs its CI pre-check before a push, and
# 18+ paths never reach GitHub (global/git-hooks/pre-push).
if [ -z "$(git config --global --get core.hooksPath 2>/dev/null)" ] || [ "$(git config --global --get core.hooksPath)" = "$CS/git-hooks" ]; then
  git config --global core.hooksPath "$CS/git-hooks"
fi

# First copy of the boot files, so a session whose 3 s refresh fails still has them.
[ -f "$CS/team-guard.mjs" ] && { echo '{}' | node "$CS/team-guard.mjs" start >/dev/null || echo "claude-setup: could not fetch the boot files"; }
# Permissions sync (global/permissions-sync.sh), now and at every session start.
[ -n "$GUARDS" ] && { bash "$GUARDS/permissions-sync.sh" || echo "claude-setup: could not sync permissions"; }
# #750: the repo's named agents go to ~/.claude/agents (plugin agents would get a "setup-guards:" prefix, so they stay user agents);
# plugins-refresh.sh repeats this at every thread start.
[ -f "$CS/agents-sync.sh" ] && { bash "$CS/agents-sync.sh" || echo "claude-setup: could not sync the named agents"; }
exit 0

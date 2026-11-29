#!/usr/bin/env bash
# Copies the repo's named agents (.claude/agents/*.md of the claude-setup-mods plugin checkout) to ~/.claude/agents, so a
# cloud thread of ANY project can start them with subagent_type (#750; repo agents load only inside the repo, user-level
# ones load in every working directory). Run by plugins-refresh.sh after the plugins are at main, and once by cloud/setup.sh.
# A manifest lists the names this script owns: only those are updated or removed; a person's own agent file (a name not
# in the manifest, a dangling symlink included) is left alone; a missing or empty source changes nothing. The manifest is
# written BEFORE the copies (claim first), so a killed run never leaves a copied file that a later run takes for a person's
# own. Every copy goes through a temp file and mv; one failed copy does not stop the rest. A manifest damaged by hand (a
# line naming a person's own .md file) can still get that file removed; names with a slash or a leading dot or not ending
# in .md are never removed. Never blocks: always exit 0, one line on failure.
SRC="$HOME/.claude/plugins/marketplaces/claude-setup-mods/.claude/agents"
DST="$HOME/.claude/agents"
MAN="$HOME/.claude/claude-setup/agents-synced.txt"
writeman() { [ -f "$MAN" ] && [ "$(cat "$MAN")" = "$1" ] && return 0; printf '%s\n' "$1" > "$MAN.tmp" && mv -f "$MAN.tmp" "$MAN"; }
sync() {
  [ -d "$SRC" ] || return 0
  local files=() f n owned="" old="" rc=0
  for f in "$SRC"/*.md; do [ -f "$f" ] && files+=("$f"); done
  [ "${#files[@]}" -gt 0 ] || return 0
  mkdir -p "$DST" "$(dirname "$MAN")" || return 1
  [ -f "$MAN" ] && old="$(cat "$MAN")"
  for f in "${files[@]}"; do
    n="$(basename "$f")"
    # An existing file that we did not claim is a person's own: leave it.
    if { [ -e "$DST/$n" ] || [ -L "$DST/$n" ]; } && ! printf '%s\n' "$old" | grep -qxF "$n"; then continue; fi
    owned="${owned}${n}"$'\n'
  done
  owned="$(printf '%s' "$owned" | sort -u)"
  # Claim before copying.
  writeman "$(printf '%s\n%s\n' "$old" "$owned" | sed '/^$/d' | sort -u)" || return 1
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    cmp -s "$SRC/$n" "$DST/$n" && continue
    if ! { cp "$SRC/$n" "$DST/.$n.tmp" && mv -f "$DST/.$n.tmp" "$DST/$n"; }; then rm -f "$DST/.$n.tmp"; rc=1; fi
  done <<< "$owned"
  # Names we wrote earlier that the source no longer has.
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    case "$n" in */*|.*) continue ;; *.md) ;; *) continue ;; esac
    [ -f "$SRC/$n" ] || rm -f "$DST/$n"
  done <<< "$old"
  writeman "$owned" || return 1
  return $rc
}
sync 2>/dev/null || echo "claude-setup: agent sync failed; named agents may be missing or old"
exit 0

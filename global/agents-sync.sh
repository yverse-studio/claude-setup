#!/usr/bin/env bash
# Copies the repo's named agents (.claude/agents/*.md of the claude-setup-mods plugin checkout) to ~/.claude/agents, so a
# cloud thread of ANY project can start them with subagent_type (#750; repo agents load only inside the repo, user-level
# ones load in every working directory). Run by plugins-refresh.sh after the plugins are at main, and once by cloud/setup.sh.
# A manifest lists the names this script wrote: only those are updated or removed; a person's own agent file (a name not
# in the manifest) is never touched; a missing or empty source changes nothing. Never blocks: always exit 0, one line on failure.
SRC="$HOME/.claude/plugins/marketplaces/claude-setup-mods/.claude/agents"
DST="$HOME/.claude/agents"
MAN="$HOME/.claude/claude-setup/agents-synced.txt"
sync() {
  [ -d "$SRC" ] || return 0
  local files=() f n
  for f in "$SRC"/*.md; do [ -f "$f" ] && files+=("$f"); done
  [ "${#files[@]}" -gt 0 ] || return 0
  mkdir -p "$DST" "$(dirname "$MAN")" || return 1
  local old="" new="" cur
  [ -f "$MAN" ] && old="$(cat "$MAN")"
  for f in "${files[@]}"; do
    n="$(basename "$f")"
    # An existing file that we did not write is a person's own: leave it.
    if [ -e "$DST/$n" ] && ! printf '%s\n' "$old" | grep -qxF "$n"; then continue; fi
    cmp -s "$f" "$DST/$n" || cp "$f" "$DST/$n" || return 1
    new="${new}${n}"$'\n'
  done
  # Names we wrote earlier that the source no longer has.
  while IFS= read -r n; do
    [ -n "$n" ] || continue
    [ -f "$SRC/$n" ] || rm -f "$DST/$n"
  done <<< "$old"
  cur="$(printf '%s' "$new" | sort -u)"
  if [ "$cur" != "$old" ]; then printf '%s\n' "$cur" > "$MAN.tmp" && mv "$MAN.tmp" "$MAN" || return 1; fi
}
sync 2>/dev/null || echo "claude-setup: agent sync failed; named agents may be missing or old"
exit 0

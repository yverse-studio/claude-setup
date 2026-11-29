#!/usr/bin/env node
// cloud/setup.sh runs this after the setup-skills / setup-domains plugins installed (#752), and global/plugins-refresh.sh at every
// thread start with the names the installed plugins ship (#810). Usage: node skill-overrides.mjs <skill name>...
// It sets each given name to "off" in `skillOverrides` of ~/.claude/settings.json, so a claude-setup thread lists an own skill once
// (the plugin copy `setup-skills:<name>`, kept current by global/plugins-refresh.sh; plugin skills are not affected by skillOverrides) instead of twice.
// Known limit: the setting matches skill names only, so a product repo with its own project skill of the same name loses that
// copy too; the plugin copy with the same content stays listed.
// The names it wrote are kept in ~/.claude/claude-setup/skill-overrides.json ("owned"). A given name becomes owned only when it was absent
// from skillOverrides, or it was owned and is still "off". A name a person set (any value, also "off") is theirs: never changed, never
// owned, never taken back. Every earlier owned name that is no longer given goes, if its value is still "off". No names at all takes
// back everything it owns. Every other key stays. Idempotent.
// A missing settings file is created; a settings or owned file that does not parse is left untouched. Always exits 0.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const names = [...new Set(process.argv.slice(2).filter(Boolean))]
const file = join(homedir(), '.claude', 'settings.json')
const ownedFile = join(homedir(), '.claude', 'claude-setup', 'skill-overrides.json')
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v)
// Written through a temp file and a rename, so another start hook reading the same file never sees half of it.
const save = (f, text) => { mkdirSync(dirname(f), { recursive: true }); const t = `${f}.${process.pid}.tmp`; writeFileSync(t, text); renameSync(t, f) }
try {
  let s = {}
  if (existsSync(file)) {
    s = JSON.parse(readFileSync(file, 'utf8'))
    if (!plain(s)) throw new Error('settings: not a JSON object')
  }
  let before = []
  if (existsSync(ownedFile)) {
    before = JSON.parse(readFileSync(ownedFile, 'utf8'))
    if (!Array.isArray(before) || before.some((n) => typeof n !== 'string')) throw new Error('owned list: not an array of names')
  }
  const o = { ...(plain(s.skillOverrides) ? s.skillOverrides : {}) }
  for (const n of before) if (!names.includes(n) && o[n] === 'off') delete o[n]
  const mine = []
  for (const n of names) {
    if (!(n in o)) { o[n] = 'off'; mine.push(n) } else if (before.includes(n) && o[n] === 'off') mine.push(n)
  }
  const had = plain(s.skillOverrides)
  if (JSON.stringify(o) !== JSON.stringify(s.skillOverrides) && (had || Object.keys(o).length)) {
    s.skillOverrides = o
    save(file, JSON.stringify(s, null, 2))
  }
  if (JSON.stringify(mine) !== JSON.stringify(before)) save(ownedFile, JSON.stringify(mine))
} catch (e) {
  console.error(`claude-setup: skillOverrides not changed, ${file} left as it is (${e.message})`)
}

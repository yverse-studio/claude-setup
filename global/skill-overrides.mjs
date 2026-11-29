#!/usr/bin/env node
// cloud/setup.sh runs this after the setup-skills / setup-domains plugins installed (#752). Usage: node skill-overrides.mjs <skill name>...
// It sets each given name to "off" in `skillOverrides` of ~/.claude/settings.json, so a claude-setup thread lists an own skill once
// (the plugin copy `setup-skills:<name>`; plugin skills are not affected by skillOverrides) instead of twice.
// Known limit: the setting matches skill names only, so a product repo with its own project skill of the same name loses that
// copy too; the plugin copy with the same content stays listed.
// Keeps every other key and every skillOverrides entry that is not in the given names. Idempotent. A missing file is created;
// a file that does not parse to an object is left untouched. Always exits 0 so the rest of the setup script runs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const names = process.argv.slice(2).filter(Boolean)
const file = join(homedir(), '.claude', 'settings.json')
try {
  if (names.length) {
    let s = {}
    if (existsSync(file)) {
      s = JSON.parse(readFileSync(file, 'utf8'))
      if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('not a JSON object')
    }
    const o = s.skillOverrides && typeof s.skillOverrides === 'object' && !Array.isArray(s.skillOverrides) ? s.skillOverrides : {}
    const next = { ...o, ...Object.fromEntries(names.map((n) => [n, 'off'])) }
    if (JSON.stringify(next) !== JSON.stringify(s.skillOverrides)) {
      s.skillOverrides = next
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(s, null, 2))
    }
  }
} catch (e) {
  console.error(`claude-setup: skillOverrides not written, ${file} left as it is (${e.message})`)
}

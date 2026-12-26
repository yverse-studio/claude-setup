#!/usr/bin/env node
// Run after changing a guard under global/: node scripts/guard-set.mjs
// Writes global/guards.json, the hash set the mirror checks a plugin copy against (#922, #880; scripts/guard-set.test.mjs keeps it
// current).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { guardSetManifest } from '../global/team-guard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(root, 'global/guards.json'), `${JSON.stringify(guardSetManifest((f) => readFileSync(join(root, 'global', f), 'utf8')), null, 2)}\n`)
  console.log('global/guards.json written')
}

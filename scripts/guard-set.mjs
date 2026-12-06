#!/usr/bin/env node
// Run after changing a guard under global/: node scripts/guard-set.mjs
// Writes global/guards.json, the hash set the mirror checks a plugin copy against (#922, #880; scripts/guard-set.test.mjs keeps it
// current), and the doubled-skills list in cloud/setup.sh (scripts/doubled-skills.mjs; scripts/check.mjs fails on drift).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blockRe, doubledSkills, renderBlock } from './doubled-skills.mjs'
import { guardSetManifest } from '../global/team-guard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export const syncDoubled = (sh, doubled = () => doubledSkills(root)) => (blockRe.test(sh) ? sh.replace(blockRe, () => renderBlock(doubled())) : sh)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(root, 'cloud/setup.sh')
  const before = readFileSync(file, 'utf8')
  const after = syncDoubled(before)
  if (after !== before) writeFileSync(file, after)
  writeFileSync(join(root, 'global/guards.json'), `${JSON.stringify(guardSetManifest((f) => readFileSync(join(root, 'global', f), 'utf8')), null, 2)}\n`)
  console.log(`global/guards.json written; cloud/setup.sh ${after === before ? 'already in step' : 'doubled-skills list updated'}`)
}

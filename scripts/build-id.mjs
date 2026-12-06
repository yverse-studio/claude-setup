#!/usr/bin/env node
// #870 The build id: the first 12 of the sha256 over path, size and sha256 of every file of a build folder
// (build-check.json, build-id.txt, log.txt, traceback.txt, errors.txt, game/saves and game/cache left out). One home: build-check.mjs imports it, and new-project copies this
// file into a game as scripts/build-id.mjs, so the id a build writes into itself is the id `build-check.mjs stamp` names.
//   node scripts/build-id.mjs <build dir> [--write <file>]   prints the id; --write puts it into <file> (inside the build is fine)
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SKIP = new Set(['build-check.json', 'build-id.txt', 'log.txt', 'traceback.txt', 'errors.txt']) // the stamp, the id and the files a Ren'Py run writes into the build
const SKIP_DIRS = new Set(['game/saves', 'game/cache']) // run-time folders of a Ren'Py build, left out so playing the build does not change its id
export const sha256 = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')

export function manifest(dir) {
  const files = []
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) { if (!SKIP_DIRS.has(relative(dir, f).split(sep).join('/'))) walk(f) } else if (e.isFile() && !SKIP.has(e.name)) files.push(f) } }
  walk(dir)
  const lines = files.map((f) => ({ f, rel: relative(dir, f).split(sep).join('/') })).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    .map(({ f, rel }) => `${rel}\t${statSync(f).size}\t${sha256(f)}`)
  const id = createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 12)
  return { id, lines }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, flag, out] = process.argv.slice(2)
  if (!dir || (flag && (flag !== '--write' || !out))) { console.error('usage: build-id.mjs <build dir> [--write <file>]'); process.exit(2) }
  const { id } = manifest(resolve(dir))
  if (out) writeFileSync(resolve(out), `${id}\n`)
  console.log(id)
}

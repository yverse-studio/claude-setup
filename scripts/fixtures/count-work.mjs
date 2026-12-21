// Preload for scripts/forged-relay.test.mjs (node --import): counts the transcript reads and the JSON.parse calls of one hook process and writes them to WORK_LOG at exit.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
let reads = 0, parses = 0
const read = fs.readFileSync, parse = JSON.parse
fs.readFileSync = (f, ...a) => { if (String(f).endsWith('t.jsonl')) reads++; return read(f, ...a) }
JSON.parse = (...a) => { parses++; return parse(...a) }
syncBuiltinESMExports()
process.on('exit', () => fs.writeFileSync(process.env.WORK_LOG, JSON.stringify({ reads, parses })))

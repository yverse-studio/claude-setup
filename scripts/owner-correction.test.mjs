// #868 slice 3 of the owner-regressions plan (#865): a brief or relay with `Owner correction: <link of his message>` cannot post `Done:` until the list holds an active row for that message.
// Gate goals G3.1 to G3.6; each was red on main before ownerCorrectionMissing existed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ownerCorrectionMissing as correctionOf, ownerCorrectionBrief } from '../global/asset-guard.mjs'
import { seen } from './guard-seen.mjs'
import { renderBrief, CARD_MAX } from '../global/card-render.mjs'
import { buildCard } from './coordinator-card.mjs'

const ownerCorrectionMissing = seen('owner-correction', correctionOf, (brief, env) => ({ env, transcript: () => brief }))
const here = dirname(fileURLToPath(import.meta.url))
const ORH = '| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |\n|---|---|---|---|---|---|---|---|---|'
const row = (id, o = {}) => `| ${id} | 2026-12-06 | "characters stand in A-pose, they look floating" | ${o.source ?? 'https://claude.ai/code/x#cmsg_01ABC'} | all | cmd: node ok.mjs | none, a number check | ${o.old ?? 'none, nothing replaced'} | ${o.status ?? 'active'} |`
const list = (...rows) => ['## Rows', ORH, ...rows, '', '## Build scenes', '| Scene | Ref |', '|---|---|', ''].join('\n')
const post = (text) => ({ text })
const DONE = 'Done: https://github.com/yverse-studio/claude-setup/pull/1'
const BRIEF = 'Role: Programmer · Kit: setup · Size: S\nOwner correction: [his message](#cmsg_01ABC)\nStart: read MEMORY.md first'
function withList(text, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'owner-corr-'))
  try { if (text !== null) writeFileSync(join(dir, 'OWNER-REGRESSIONS.md'), text); return fn({ ...process.env, CLAUDE_SETUP_PROJECT_FILES: dir }) } finally { rmSync(dir, { recursive: true, force: true }) }
}
const check = (brief, text, env, tool = 'mcp__hearthbot__post_message') => ownerCorrectionMissing(tool, post(text), brief, env)

test('G3.1 the brief line without a row refuses Done:, the row lets it pass', () => {
  withList(list(row('OR-01', { source: 'https://claude.ai/code/x#cmsg_09ZZZ' })), (env) => assert.match(check(BRIEF, DONE, env), /OR-<nn>|row/, 'a row for another message does not count'))
  withList(null, (env) => assert.match(check(BRIEF, DONE, env), /OWNER-REGRESSIONS\.md/, 'no list at all'))
  withList(list(row('OR-01')), (env) => assert.equal(check(BRIEF, DONE, env), null))
  withList(list(row('OR-01', { status: 'retired https://claude.ai/x#cmsg_5' })), (env) => assert.match(check(BRIEF, DONE, env), /active/, 'a retired row is no row'))
  withList(list(), (env) => assert.equal(check(BRIEF, 'working on it', env), null, 'only Done: is checked'))
  withList(null, (env) => assert.equal(check(BRIEF, DONE, env, 'Bash'), null, 'other tools are not checked'))
})
test('G3.2 a relay that adds the line later counts the same', () => {
  const later = 'Role: Programmer · Kit: setup · Size: S\n<relay from="coordinator">Owner correction: https://claude.ai/code/p?thread=cmsg_01ABC</relay>'
  withList(list(), (env) => assert.match(check(later, DONE, env), /Owner correction/))
  withList(list(row('OR-01')), (env) => assert.equal(check(later, DONE, env), null))
})
test('G3.3 a line with no message link is refused at Done: with the asked form', () => {
  withList(list(row('OR-01')), (env) => assert.match(check('Owner correction: he said the feet float', DONE, env), /Owner correction: <link of his message>/))
})
test('G3.4 a brief without the line, or with the untouched template line, behaves as on main', () => {
  withList(null, (env) => {
    assert.equal(check('Role: Programmer\nStart: read MEMORY.md first', DONE, env), null)
    assert.equal(check('Owner correction: <link of his message; delete otherwise>', DONE, env), null)
  })
})
test('G3.5 the brief template shows the optional line and the card stays under CARD_MAX', () => {
  const teams = readFileSync(join(here, '..', 'docs', 'TEAMS.md'), 'utf8')
  assert.match(renderBrief('Programmer', teams), /^Owner correction: <link of his message[^\n]*delete otherwise>$/m)
  const card = buildCard()
  assert.ok(card.length < CARD_MAX, String(card.length))
  assert.match(card, /Owner correction:/)
})
test('G3.6 a row whose Old files cell is empty refuses Done:, `none, <why>` and hashes pass', () => {
  withList(list(row('OR-01', { old: '' })), (env) => assert.match(check(BRIEF, DONE, env), /Old files/))
  withList(list(row('OR-01', { old: 'none, nothing replaced' })), (env) => assert.equal(check(BRIEF, DONE, env), null))
  withList(list(row('OR-01', { old: 'a1b2c3d4e5f6' })), (env) => assert.equal(check(BRIEF, DONE, env), null))
})

// Gate round 1 (#890): the harness writes a brief into the transcript with its angle brackets as entities.
test('G3.4 the untouched template line in its entity form is no line; entity-escaped and autolink links are read', () => {
  const tpl = 'Owner correction: &lt;link of his message; delete otherwise&gt;'
  withList(null, (env) => assert.equal(check(tpl, DONE, env), null, 'entity template line'))
  withList(list(), (env) => {
    assert.match(check('Owner correction: &lt;https://claude.ai/code/p?thread=cmsg_01ABC&gt;', DONE, env), /no row/, 'an autolink in entity form is checked')
    assert.match(check('Owner correction: <https://claude.ai/code/p?thread=cmsg_01ABC>', DONE, env), /no row/, 'a raw autolink is checked')
    assert.match(check('Owner correction: [his message](#cmsg_01ABC)', DONE, env), /no row/, 'a Markdown link is checked')
  })
  withList(list(row('OR-01')), (env) => {
    assert.equal(check('Owner correction: &lt;https://claude.ai/code/p?thread=cmsg_01ABC&gt;', DONE, env), null)
    assert.equal(check('Owner correction: <https://claude.ai/code/p?thread=cmsg_01ABC>', DONE, env), null)
  })
})
test('G3.1 and G3.2 through the transcript: spawn wake with an escaped brief, then a later coordinator relay', () => {
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const entry = (text) => JSON.stringify({ type: 'user', message: { content: text } })
  const spawn = entry(`<wake reason="spawn" current-time="2026-12-06T16:34:04Z">\n<relay from="coordinator" reason="spawn">\n<note>\n${esc('Role: Programmer · Kit: setup · Size: S\nOwner correction: <link of his message; delete otherwise>')}\n</note>\n</relay>\n</wake>`)
  const relay = entry(`<relay from="coordinator" session="s" current-time="2026-12-06T17:00:00Z">\n<note>\n${esc('Owner correction: [his message](#cmsg_01ABC)')}\n</note>\n</relay>`)
  const origin = () => true
  withList(list(), (env) => {
    assert.equal(check(ownerCorrectionBrief(spawn, origin), DONE, env), null, 'the template line alone, as the harness writes it, is no line')
    assert.match(check(ownerCorrectionBrief([spawn, relay].join('\n'), origin), DONE, env), /no row/, 'G3.2: the later relay adds the line')
    assert.match(check(ownerCorrectionBrief([spawn, relay].join('\n'), () => false), DONE, env) ?? 'none', /none/, 'a row the projects server did not deliver counts nothing')
  })
  withList(list(row('OR-01')), (env) => assert.equal(check(ownerCorrectionBrief([spawn, relay].join('\n'), origin), DONE, env), null))
  const inSpawn = entry(`<wake reason="spawn">\n<relay from="coordinator" reason="spawn">\n<note>\n${esc('Role: Programmer · Kit: setup · Size: S\nOwner correction: [his message](#cmsg_01ABC)')}\n</note>\n</relay>\n</wake>`)
  withList(list(), (env) => assert.match(check(ownerCorrectionBrief(inSpawn, origin), DONE, env), /no row/, 'G3.1: the line in the spawn brief itself'))
})

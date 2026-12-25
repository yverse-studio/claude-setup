// Companyxy report 2026-11-12, points 3 to 8: each gate below was red (missing) before scripts/pipeline-gates.mjs existed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { sheetProblems, fitReportProblems, lookStateProblems, driverProblems, stalePreviews, refreshPreview, intakeProblems, bodyInventory } from './pipeline-gates.mjs'

const SHEET = `# Character sheet: Mira
## Story (stage 1)
- Age: 24
## Look (stage 2, locked by the owner)
- Height: 168 cm
- Measurements: 86 / 62 / 92 cm
- Base body and preset: female base, BT_curvy 0.6
- Silhouette numbers: waist girth 62 cm, hip gap 4 cm
- Hair: copper like an old penny, shoulder length, wavy
- Palette: copper, cream, teal
## Approval
- Look-Lock: https://claude.ai/code/card/abc · 2026-11-12`

test('point 3: no model without a cast sheet that has measures and a look lock', () => {
  assert.deepEqual(sheetProblems(SHEET), [])
  assert.match(sheetProblems(SHEET.replace('- Measurements: 86 / 62 / 92 cm', '- Measurements: <bust / waist / hips cm>')).join('|'), /Measurements/)
  assert.match(sheetProblems(SHEET.replace('Age: 24', 'Age: 17')).join('|'), /Age/)
  assert.match(sheetProblems(SHEET.replace(/- Look-Lock:.*/, '- Look-Lock: <owner card link> · <date>')).join('|'), /Look-Lock/)
  assert.match(sheetProblems(SHEET.replace(/- Look-Lock:.*/, '')).join('|'), /Look-Lock/)
  assert.match(sheetProblems(SHEET.replace(/- Look-Lock:.*/, '- Look-Lock: owner card, 2026-11-12')).join('|'), /Look-Lock/) // the bare word card is no proof
  assert.deepEqual(sheetProblems(SHEET.replace(/- Look-Lock:.*/, '- Look-Lock: #cmsg_01ABCDEFG · 2026-11-12')), [])
  assert.match(sheetProblems(SHEET.replace('Height: 168 cm', 'Height: tall')).join('|'), /Height/)
})

test('#599: a sheet with a look lock has DECISIONS.md beside it, through the CLI too', () => {
  const dir = mkdtempSync(join(tmpdir(), 'decisions-'))
  try {
    assert.match(sheetProblems(SHEET, dir).join('|'), /DECISIONS\.md[^|]*decisions-/)
    writeFileSync(join(dir, 'DECISIONS.md'), '- 2026-11-10 succubus outfit: chosen, https://claude.ai/code/card/x\n')
    assert.deepEqual(sheetProblems(SHEET, dir), [])
    assert.match(sheetProblems(SHEET, 'no-such-folder').join('|'), /none in \/[^|]*no-such-folder[^|]*Owner decisions/, 'a relative folder is named in full, and the hint names the paragraph')
    rmSync(join(dir, 'DECISIONS.md'))
    assert.deepEqual(sheetProblems(SHEET.replace(/- Look-Lock:.*/, ''), dir).filter((p) => p.startsWith('DECISIONS')), [], 'no second line for a sheet that already lacks its look lock')
    writeFileSync(join(dir, 'SHEET.md'), SHEET)
    const cli = (f) => spawnSync('node', [join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs'), 'sheet', f], { encoding: 'utf8' })
    const red = cli(join(dir, 'SHEET.md')); assert.equal(red.status, 1); assert.match(red.stdout + red.stderr, /DECISIONS\.md/)
    writeFileSync(join(dir, 'DECISIONS.md'), 'x\n')
    assert.equal(cli(join(dir, 'SHEET.md')).status, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('point 4: a fit report must cover every BT preset and every CH key, each inside the limit', () => {
  const state = (mm = 1) => ({ depth_mm: mm, face_deep_pct: 0.1 })
  const piece = { after: { rika: state(), saki: state(), BT_slim: state(), BT_curvy: state(), char_rika: state(), char_yumeka: state(), char_lily: state(), pass: true } }
  const report = { _inventory: { BT: ['BT_slim', 'BT_curvy'], CH: ['CH_rika', 'CH_yumeka', 'CH_lily'] }, CL_vest: { top: piece } }
  assert.deepEqual(fitReportProblems(report), [])
  const missing = structuredClone(report); delete missing.CL_vest.top.after.char_lily; delete missing.CL_vest.top.after.BT_curvy
  assert.match(fitReportProblems(missing).join('|'), /CL_vest\/top[^|]*char_lily[^|]*BT_curvy|CL_vest\/top[^|]*BT_curvy[^|]*char_lily/)
  const clip = structuredClone(report); clip.CL_vest.top.after.char_yumeka = state(35)
  assert.match(fitReportProblems(clip).join('|'), /char_yumeka[^|]*35/)
  assert.match(fitReportProblems({ CL_vest: { top: piece } }).join('|'), /_inventory/, 'no inventory, no gate')
})

test('point 5: every look state sets every look switch, and no driver has a dead variable', () => {
  const ok = { switches: ['tights_on', 'shoes_on'], states: { nackt: { tights_on: 0, shoes_on: 0 }, buero: { tights_on: 1, shoes_on: 1 } } }
  assert.deepEqual(lookStateProblems(ok), [])
  const bad = { switches: ['tights_on', 'shoes_on'], states: { nackt: { shoes_on: 0 }, buero: { tights_on: 1, shoes_on: 1 } } }
  assert.match(lookStateProblems(bad).join('|'), /nackt[^|]*tights_on/)
  assert.match(lookStateProblems({ switches: [], states: {} }).join('|'), /no look switches/)
  const drv = (expression, vars, type = 'SCRIPTED') => ({ owner: 'Rika', path: 'key_blocks["Foot_In_Shoe"].value', type, expression, variables: vars })
  const good = drv('toe + heel', [{ name: 'toe', targets: [{ id: 'Armature', data_path: 'pose.bones["toe"].rotation_euler[0]', resolved: true }] }, { name: 'heel', targets: [{ id: 'Armature', data_path: 'x', resolved: true }] }])
  assert.deepEqual(driverProblems([good]), [])
  const dead = drv('toe', [{ name: 'toe', targets: [{ id: 'Armature', data_path: 'x', resolved: true }] }, { name: 'ankle', targets: [{ id: 'Armature', data_path: 'y', resolved: true }] }])
  assert.match(driverProblems([dead]).join('|'), /ankle[^|]*not used/)
  const xform = drv('a', [{ name: 'a', type: 'TRANSFORMS', targets: [{ id: 'Armature', data_path: '', bone_target: 'foot_L', resolved: true }] }])
  assert.deepEqual(driverProblems([xform]), [], 'a transform variable has a bone, not a data path')
  const ctx = drv('a', [{ name: 'a', type: 'CONTEXT_PROP', targets: [{ id: null, data_path: '', resolved: false }] }])
  assert.deepEqual(driverProblems([ctx]), [], 'a context variable has no id')
  const lostBone = drv('a', [{ name: 'a', type: 'TRANSFORMS', targets: [{ id: 'Armature', data_path: '', bone_target: 'gone', resolved: false }] }])
  assert.match(driverProblems([lostBone]).join('|'), /does not resolve/)
  const unresolved = drv('a', [{ name: 'a', targets: [{ id: 'Armature', data_path: 'pose.bones["gone"].x', resolved: false }] }])
  assert.match(driverProblems([unresolved]).join('|'), /does not resolve/)
  const empty = drv('a', [{ name: 'a', targets: [{ id: null, data_path: '', resolved: false }] }])
  assert.match(driverProblems([empty]).join('|'), /no target/)
  assert.deepEqual(driverProblems([drv('', [{ name: 'a', targets: [{ id: 'B', data_path: 'x', resolved: true }] }], 'AVERAGE')]), [], 'non-script types use every variable')
})

test('point 7: a preview older than its final render is stale and is regenerated', () => {
  const root = mkdtempSync(join(tmpdir(), 'preview-'))
  const dir = join(root, 'ch01', 'scene_a'); mkdirSync(dir, { recursive: true })
  const put = (name, sec) => { const f = join(dir, name); writeFileSync(f, 'x'); utimesSync(f, sec, sec); return f }
  put('thumb.jpg', 1000); const final = put('final.webm', 2000)
  assert.deepEqual(stalePreviews(root).map((s) => s.dir), [dir])
  const calls = []
  const r = refreshPreview(final, (cmd, args) => { calls.push([cmd, ...args]); writeFileSync(join(dir, 'thumb.jpg'), 'new'); return { status: 0 } })
  assert.equal(r.ok, true)
  assert.match(calls[0].join(' '), /ffmpeg .*final\.webm .*thumb\.jpg/)
  assert.deepEqual(stalePreviews(root), [], 'fresh after the refresh')
  const failed = refreshPreview(final, () => ({ status: 1 }))
  assert.equal(failed.ok, false)
})

// asset-intake: a downloaded asset is processed, not listed. Each rule has one violating asset beside the happy path.
// The bases come from the body's _inventory (measure.json of fit_garment.py), never from intake.json (gate #483 r1, B2).
const BODY = { _inventory: { BT: ['BT_petite'], CH: ['CH_rika'] } }
const INV = bodyInventory(BODY)
const LICENCE = '# Licence\n- Source: https://example.org/pack\n- Licence: CC-BY 4.0\n- Commercial use: yes\n- Adult use: yes\n- Attribution: Example Studio\n'
const REPORT = { type: 'garment', rows: { BT_petite: { preview: 'preview/BT_petite.png', number: { min_mm: 2.1, inside_pct: 0 } }, char_rika: { preview: 'preview/char_rika.png', number: { min_mm: 1.8, inside_pct: 0 } } }, catalog: { bases_fitted: ['BT_petite', 'char_rika'], md5: { 'files/CL_x.blend': 'd41d8cd98f00b204e9800998ecf8427e' } } }
function asset(mutate = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'intake-'))
  for (const d of ['source', 'files', 'preview']) mkdirSync(join(dir, d))
  writeFileSync(join(dir, 'source', 'pack.zip'), 'zip')
  writeFileSync(join(dir, 'files', 'CL_x.blend'), 'blend')
  writeFileSync(join(dir, 'LICENCE.md'), LICENCE)
  for (const k of ['BT_petite', 'char_rika']) writeFileSync(join(dir, 'preview', `${k}.png`), 'png')
  writeFileSync(join(dir, 'intake.json'), JSON.stringify(REPORT))
  const past = new Date(Date.now() - 60000)
  utimesSync(join(dir, 'files', 'CL_x.blend'), past, past)
  mutate(dir)
  return dir
}
const problems = (m, inv = INV) => { const d = asset(m); try { return intakeProblems(d, inv).join('|') } finally { rmSync(d, { recursive: true, force: true }) } }
const report = (patch) => (d) => writeFileSync(join(d, 'intake.json'), JSON.stringify({ ...REPORT, ...patch }))

test('intake: bodyInventory reads the _inventory of a fit measure the same way the fit gate does', () => {
  assert.deepEqual(INV, ['BT_petite', 'char_rika'])
  assert.deepEqual(bodyInventory({}), [])
})

test('intake: a processed asset with a row and preview per base passes', () => {
  assert.equal(problems(), '')
})

test('intake: without the body inventory it fails, and a report that fits fewer bases than the body has fails', () => {
  assert.match(problems(() => {}, []), /no body inventory/)
  // the author cannot shorten the list: the body has three bases, intake.json fits two
  assert.match(problems(() => {}, [...INV, 'BT_tall']), /base BT_tall: no row.*catalog\.bases_fitted lacks BT_tall/)
  // an inventory typed into intake.json is ignored
  assert.match(problems(report({ inventory: ['char_rika'] }), [...INV, 'BT_tall']), /base BT_tall: no row/)
})

test('intake: a missing or empty source/ fails', () => {
  assert.match(problems((d) => rmSync(join(d, 'source', 'pack.zip'))), /source\/ is missing or empty/)
})

test('intake: no licence note, or a placeholder field, fails (quarantine)', () => {
  assert.match(problems((d) => rmSync(join(d, 'LICENCE.md'))), /_quarantine/)
  assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace('CC-BY 4.0', '<licence>'))), /"Licence:"/)
  assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace('- Adult use: yes\n', ''))), /"Adult use:"/)
})

test('intake: Adult use or Commercial use "no", or an unclear answer, goes to quarantine (gate #483 r1, B3)', () => {
  for (const [field, value] of [['Adult use', 'no'], ['Commercial use', 'No, personal use only'], ['Adult use', 'unclear'], ['Commercial use', 'unknown'], ['Adult use', 'nein']]) {
    assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace(new RegExp(`${field}: yes`), `${field}: ${value}`))), new RegExp(`"${field}: .*_quarantine`), `${field}: ${value}`)
  }
  assert.equal(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace('Attribution: Example Studio', 'Attribution: none required'))), '', 'no attribution needed is fine')
})

test('intake: Adult use and Commercial use are allow-lists, only yes or ja passes', () => {
  for (const field of ['Adult use', 'Commercial use']) {
    for (const value of ['?', 'not specified', 'keine Angabe', 'maybe', 'see website', 'permitted?', 'yes?', 'Yes ?', 'yes (non-commercial)', 'Yes - personal use only', 'ja, aber nicht kommerziell', 'yes/no', 'Yes, except sexual content', 'Non-commercial only', 'CC BY-NC', 'Not permitted', 'personal use only', '-']) {
      assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace(`${field}: yes`, `${field}: ${value}`))), new RegExp(`"${field}: .*_quarantine`), `${field}: ${value}`)
    }
    for (const value of ['yes', 'Yes.', 'ja']) assert.equal(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace(`${field}: yes`, `${field}: ${value}`))), '', `${field}: ${value}`)
  }
})

test('intake: a report that is only a file list fails', () => {
  assert.match(problems((d) => rmSync(join(d, 'intake.json'))), /file list/)
  assert.match(problems((d) => writeFileSync(join(d, 'intake.json'), JSON.stringify({ type: 'garment', files: ['a.fbx', 'b.png'] }))), /no rows/)
})

test('intake: every base of the inventory needs a row, a preview and a number', () => {
  assert.match(problems(report({ rows: { BT_petite: REPORT.rows.BT_petite } })), /base char_rika: no row/)
  assert.match(problems((d) => rmSync(join(d, 'preview', 'char_rika.png'))), /base char_rika: preview .* is not an image file/)
  assert.match(problems(report({ rows: { ...REPORT.rows, char_rika: { preview: 'preview/char_rika.png' } } })), /garment needs number/)
})

test('intake: a garment or hair number must be a real clearance: numeric, 0 mm or more, 0 % inside', () => {
  for (const number of [{}, 'fine', { min_mm: -12, inside_pct: 40 }, { min_mm: 1, inside_pct: 3 }, { min_mm: '2' }]) {
    assert.match(problems(report({ rows: { ...REPORT.rows, char_rika: { preview: 'preview/char_rika.png', number } } })), /char_rika: a garment needs number/, JSON.stringify(number))
  }
  assert.match(problems(report({ type: 'hair' })), /^$/)
})

test('intake: a repeated licence line must pass too, the first one does not win (gate #483 r3, N4)', () => {
  assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), `${LICENCE}- Adult use: no\n`)), /"Adult use: no".*_quarantine/)
})

test('intake: a second licence line with a note or a placeholder cannot hide a no (gate #483 r4, blocker)', () => {
  for (const second of ['Adult use: no (see <file>)', 'Adult use: <unknown>', 'Adult use: no']) {
    assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), `${LICENCE}- ${second}\n`)), /"Adult use: .*_quarantine/, second)
  }
})

test('intake: a folder, an empty file or a non-image is no preview (gate #483 r4)', () => {
  assert.match(problems((d) => { rmSync(join(d, 'preview', 'char_rika.png')); mkdirSync(join(d, 'preview', 'char_rika.png')) }), /base char_rika: preview .* is not an image file/)
  assert.match(problems((d) => writeFileSync(join(d, 'preview', 'char_rika.png'), '')), /base char_rika: preview .* is not an image file/)
  assert.match(problems((d) => { writeFileSync(join(d, 'preview', 'char_rika.txt'), 'x'); writeFileSync(join(d, 'intake.json'), JSON.stringify({ ...REPORT, rows: { ...REPORT.rows, char_rika: { preview: 'preview/char_rika.txt', number: { min_mm: 1, inside_pct: 0 } } } })) }), /base char_rika: preview preview\/char_rika\.txt must be preview\/char_rika\.png/)
})

test('intake: a preview is the base\'s own file preview/<key>.<ext>, never a shared or outside image (gate #483 r5, B1)', () => {
  const row = (preview) => report({ rows: { ...REPORT.rows, char_rika: { preview, number: REPORT.rows.char_rika.number } } })
  for (const preview of ['preview/BT_petite.png', '../out.png', 'source/s.png', 'preview/../preview/char_rika.png', 'preview/char_rika.png/']) {
    assert.match(problems((d) => { writeFileSync(join(d, 'out.png'), 'png'); writeFileSync(join(d, 'source', 's.png'), 'png'); row(preview)(d) }), /base char_rika: preview .* must be preview\/char_rika\.png/, preview)
  }
  assert.equal(problems((d) => { writeFileSync(join(d, 'preview', 'char_rika.webp'), 'webp'); row('preview/char_rika.webp')(d) }), '')
})

test('intake: a visual row needs a real reason and no bad number beside it (gate #483 r5, S1)', () => {
  const rows = (extra) => report({ type: 'eyes', rows: Object.fromEntries(INV.map((k) => [k, { preview: `preview/${k}.png`, visual: true, ...extra }])) })
  assert.match(problems(rows({ why: ' '.repeat(12) })), /visual: true with a why/)
  for (const number of [{ min_mm: -5 }, { min_mm: 1 }, { min_mm: 1, inside_pct: 4 }, 'fine']) {
    assert.match(problems(rows({ why: 'no metric for an eye in a socket', number })), /eyes number must be complete, min_mm >= 0/, JSON.stringify(number))
  }
  assert.equal(problems(rows({ why: 'no metric for an eye in a socket', number: { min_mm: 0.4, inside_pct: 0 } })), '')
})

test('intake: odd files give RED lines, not a stack trace (gate #483 r5, S2)', () => {
  assert.match(problems((d) => { rmSync(join(d, 'source'), { recursive: true }); writeFileSync(join(d, 'source'), 'x') }), /source\/ is missing or empty/)
  assert.match(problems((d) => { rmSync(join(d, 'files'), { recursive: true }); writeFileSync(join(d, 'files'), 'x') }), /^$/)
  for (const bad of ['null', '[]', '"x"']) assert.match(problems((d) => writeFileSync(join(d, 'intake.json'), bad)), /intake.json is not an object/, bad)
})

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs')
const cli = (...args) => spawnSync(process.execPath, [GATE, 'intake', ...args], { encoding: 'utf8' })

test('intake CLI: OK with the body inventory, RED without it, and a bad --inventory is a RED line (gate #483 r5, S2)', () => {
  const d = asset()
  try {
    const measure = join(d, 'measure.json')
    writeFileSync(measure, JSON.stringify(BODY))
    const ok = cli(d, '--inventory', measure)
    assert.equal(ok.status, 0, ok.stdout + ok.stderr)
    assert.match(ok.stdout, /^OK intake/m)
    for (const args of [[d], [d, '--inventory'], [d, '--inventory', join(d, 'nope.json')]]) {
      const red = cli(...args)
      assert.equal(red.status, 1, args.join(' '))
      assert.match(red.stdout, /^RED /m)
      assert.doesNotMatch(red.stderr, /at .*\.mjs/, 'no stack trace')
    }
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('intake: the catalog is type-checked, bases_fitted an array of names and md5 an object of hashes (gate #483 r4)', () => {
  assert.match(problems(report({ catalog: { bases_fitted: 'BT_petite char_rika', md5: REPORT.catalog.md5 } })), /bases_fitted must be an array/)
  assert.match(problems(report({ catalog: { bases_fitted: [1, 2], md5: REPORT.catalog.md5 } })), /bases_fitted must be an array/)
  assert.match(problems(report({ catalog: { bases_fitted: REPORT.catalog.bases_fitted, md5: ['d41d8cd98f00b204e9800998ecf8427e'] } })), /md5 is empty/)
  assert.match(problems(report({ catalog: { bases_fitted: REPORT.catalog.bases_fitted, md5: { 'files/CL_x.blend': 'abc' } } })), /no md5 hash/)
})

test('intake: a prop is a type the skill promises, so the check accepts it (visual-only with a reason) and keeps the rest (gate #483 r4)', () => {
  const prop = (why) => report({ type: 'prop', rows: Object.fromEntries(INV.map((k) => [k, { preview: `preview/${k}.png`, visual: true, why }])) })
  assert.equal(problems(prop('held in the right hand on every base, 4 views checked')), '')
  assert.match(problems(prop('ok')), /visual: true with a why/)
  assert.match(problems(report({ type: 'weapon' })), /type "weapon" is none of garment, hair, eyes, face, prop/)
})

test('intake: a bold licence label cannot hide its value (gate #483 r2, F1)', () => {
  for (const [label, bad] of [['Adult use', 'no'], ['Commercial use', 'Non-commercial only']]) {
    assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace(`- ${label}: yes`, `- **${label}:** ${bad}`))), new RegExp(`"${label}: ${bad}.*_quarantine`))
    assert.match(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace(`- ${label}: yes`, `- **${label}**: ${bad}`))), new RegExp(`"${label}: ${bad}.*_quarantine`))
  }
  assert.equal(problems((d) => writeFileSync(join(d, 'LICENCE.md'), LICENCE.replace('- Adult use: yes', '- **Adult use:** yes'))), '')
})

test('intake: the type is one of garment, hair, eyes, face, prop', () => {
  assert.match(problems(report({ type: 'shoes' })), /type "shoes" is none of/)
  assert.match(problems(report({ type: 'Garment' })), /type "Garment" is none of/)
  assert.match(problems(report({ type: undefined })), /is none of/)
})

test('intake: eyes and faces may be visual-only with a reason, garments and hair may not', () => {
  const visual = (type, why) => report({ type, rows: Object.fromEntries(INV.map((k) => [k, { preview: `preview/${k}.png`, visual: true, why }])) })
  assert.equal(problems(visual('eyes', 'no metric for an eye in a socket, 4 views checked')), '')
  assert.match(problems(visual('eyes', 'ok')), /visual: true with a why/)
  assert.match(problems(visual('hair', 'looks fine in the render here')), /hair needs number/)
  // an eye or face row that carries a number refuses a negative clearance too (gate #483 r2, F4)
  const eyeNum = (n) => report({ type: 'eyes', rows: Object.fromEntries(INV.map((k) => [k, { preview: `preview/${k}.png`, number: n }])) })
  assert.match(problems(eyeNum({ min_mm: -3, inside_pct: 0 })), /eyes number must be complete, min_mm >= 0/)
  assert.equal(problems(eyeNum({ min_mm: 0.4, inside_pct: 0 })), '')
})

test('intake: a preview older than the asset files fails', () => {
  assert.match(problems((d) => { const old = new Date(Date.now() - 3600000); utimesSync(join(d, 'preview', 'BT_petite.png'), old, old) }), /base BT_petite: preview is older/)
})

test('intake: the catalog must list every fitted base and a hash', () => {
  assert.match(problems(report({ catalog: { bases_fitted: ['BT_petite'], md5: {} } })), /bases_fitted lacks char_rika.*md5 is empty/)
})

// #630 (GameDev 2026-11-15): the scene card lay as v3 and v4 copies and the wrong one was read; one scene folder holds one scene card.
import { sceneCardProblems } from './pipeline-gates.mjs'
const sceneFolder = (files) => {
  const d = mkdtempSync(join(tmpdir(), 'scene-630-'))
  for (const f of files) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), 'x') }
  return d
}
test('#630 cards: a conflict copy or a root copy beside the scene card is RED with every path named; one card passes', () => {
  const clean = sceneFolder(['scene/scene_card.md', 'scene/handoff.md', 'scene/pose.json'])
  const copies = sceneFolder(['scene/scene_card.md', 'scene/scene_card_v3.md', 'scene/scene-card v4 (conflict copy).md', 'scene_card.md', 'notes/card.md'])
  try {
    assert.deepEqual(sceneCardProblems(clean), [])
    const out = sceneCardProblems(copies).join('|')
    for (const p of ['scene/scene_card.md', 'scene/scene_card_v3.md', 'scene/scene-card v4 (conflict copy).md', 'scene_card.md']) assert.ok(out.includes(p), `names ${p}: ${out}`)
    assert.doesNotMatch(out, /notes/, 'an unrelated card file is not a scene card')
    const two = sceneFolder(['scene/scene_card.md', 'scene/scene_card_v3.md'])
    try {
      const pair = sceneCardProblems(two).join('|')
      assert.match(pair, /scene\/scene_card\.md.*scene\/scene_card_v3\.md|scene\/scene_card_v3\.md.*scene\/scene_card\.md/, 'a card plus one conflict copy is RED, both paths named')
      const red = spawnSync(process.execPath, [GATE, 'cards', two], { encoding: 'utf8' })
      assert.equal(red.status, 1)
      assert.match(red.stdout, /^RED .*scene_card_v3\.md/m)
    } finally { rmSync(two, { recursive: true, force: true }) }
    const cli = spawnSync(process.execPath, [GATE, 'cards', copies], { encoding: 'utf8' })
    assert.equal(cli.status, 1)
    assert.match(cli.stdout, /^RED .*scene_card_v3\.md/m)
    assert.equal(spawnSync(process.execPath, [GATE, 'cards', clean], { encoding: 'utf8' }).status, 0)
  } finally { rmSync(clean, { recursive: true, force: true }); rmSync(copies, { recursive: true, force: true }) }
})

// #631: the scene plan's pass list is the one in game-pipeline.md (a fresh plan gate passes it only when ...); the old-scene row lives there once, and the Animator rule points at it.
test('#631: the plan gate row names the old scene a plan copies, once, in the pass list; roles/animator.md points to it', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const gate = readFileSync(join(root, 'docs/game-pipeline.md'), 'utf8').split('\n').find((l) => l.startsWith('**One chapter plan, gated before any build**')) ?? ''
  assert.match(gate, /passes it only when.*every scene names the old scene it copies by path \(or says that none exists and why\)/, 'the pass list has the row, with the answer for a first scene')
  const animator = readFileSync(join(root, '.claude/skills/operator/roles/animator.md'), 'utf8')
  assert.doesNotMatch(animator, /The plan names the old scene it copies/, 'the rule is not worded a second time')
  assert.match(animator, /plan gate[^\n]*game-pipeline\.md/, 'the Animator rule points to the pass list')
})

// #689: the pre-gate file check. Fixtures live in a temp project-files folder; every red case feeds one violation to a green file.
import { pregateProblems, pregateCheck, pregateMissing as pregateOf } from '../global/asset-guard.mjs'
import { PREGATE_TOOL_NAMES } from '../global/rule-guard.mjs'
import { seen } from './guard-seen.mjs'
const pregateMissing = seen('pregate', pregateOf, (role, env) => ({ role, env }))

const PG_DOCS = {
  'docs/recipe.md': 'Passed recipe: the real garment route with a fitted shell, scored 4.9 on Mira bikini.\nSecond line about fitting.',
  'docs/pitfalls.md': [
    'Do not use alpha to hide skin showing through the garment.',
    'A strap that floats above the shoulder must be pulled with the follow key.',
    'Never bake a hem before the contact check is clean.',
    'Hair cards clip through the hood when the hood is fitted last.',
    'The gate got only one front and one back picture last time.',
  ].join('\n'),
  'docs/old-gate.md': 'Gate 3.2: skin showed at the waist, the material change did nothing.\nThe seams at the side read flat from the left.',
}
const Q = {
  recipe: 'the real garment route with a fitted shell, scored 4.9',
  p1: 'Do not use alpha to hide skin showing through the garment.',
  p2: 'A strap that floats above the shoulder must be pulled',
  p3: 'Never bake a hem before the contact check is clean.',
  p4: 'Hair cards clip through the hood when the hood is fitted last.',
  p5: 'The gate got only one front and one back picture last time.',
}
const VIEWS = ['front', 'back', 'left', 'right', 'close chest']
function pgFile({ type = 'garment', docs = ['docs/recipe.md', 'docs/pitfalls.md'], recipe = `| docs/recipe.md | ${Q.recipe} | Mira bikini 4.9 | fit it the same way |`, pitfalls, tick = 'x', score = 'Self-score: 4.8 (silhouette 5, contact 4.8, seams 4.6, skin 5)', views = VIEWS } = {}) {
  const rows = pitfalls ?? [Q.p1, Q.p2, Q.p3, Q.p4, Q.p5].map((q) => `| docs/pitfalls.md | ${q} | contact.py number |`)
  return [
    '# PREGATE: bikini', `Type: ${type}`, `Docs: ${docs.join(', ')}`,
    '## Recipe', '| Source | Quote | Passed as | Use |', '|---|---|---|---|', recipe,
    '## Pitfalls', '| # | Source | Quote | Checked by | OK |', '|---|---|---|---|---|',
    ...rows.map((r, i) => (r.startsWith('none') ? `| ${i + 1} | ${r} | | | |` : `| ${i + 1} ${r}${tick ? ` [${tick}] |` : ' |'}`)),
    score, '## Views', '| View | File |', '|---|---|', ...views.map((v) => `| ${v} | gate/bikini/${v.replace(/\s+/g, '-')}.png |`),
  ].join('\n')
}
// A pitfall row is `| <n> | <source> | <quote> | <checked by> | [x] |`: pgFile writes it from `| <source> | <quote> | <checked by> |`.
function pgProject({ list, files = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pregate-'))
  const put = (p, body) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), body) }
  for (const [p, body] of Object.entries(PG_DOCS)) put(p, body)
  for (const v of VIEWS) put(`gate/bikini/${v.replace(/\s+/g, '-')}.png`, 'png-bytes')
  if (list !== undefined) put('PREGATE-DOCS.md', list)
  for (const [p, body] of Object.entries(files)) put(p, body)
  return { root, put, done: () => rmSync(root, { recursive: true, force: true }) }
}
const LIST = '| Type | Doc | Laptop path |\n|---|---|---|\n| garment | docs/recipe.md | STUDIO_ROOT\\docs\\recipe.md |\n| garment | docs/pitfalls.md | |\n| scene | docs/pitfalls.md | |\n'
const pg = (p, text, stage = 'plan', extra = {}) => { p.put('gate/bikini/PREGATE.md', text); return pregateCheck(join(p.root, 'gate/bikini/PREGATE.md'), stage, [p.root], extra) }

test('#689 test 1: a plan with a recipe row, five pitfalls and the project list is OK', () => {
  const p = pgProject({ list: LIST })
  try { const r = pg(p, pgFile()); assert.deepEqual(r.problems, []); assert.equal(r.noList, false) } finally { p.done() }
})

test('#689 test 2: a plan is red for each violation, one assertion each', () => {
  const p = pgProject({ list: LIST })
  const red = (text, re, msg) => assert.match(pg(p, text).problems.join('\n'), re, msg)
  const rows = (...q) => q.map((x) => `| docs/pitfalls.md | ${x} | contact.py number |`)
  try {
    red(pgFile({ pitfalls: [`| docs/pitfalls.md | ${PG_DOCS['docs/old-gate.md'].split('\n')[0]} | n |`, ...rows(Q.p2, Q.p3, Q.p4, Q.p5)], docs: ['docs/recipe.md', 'docs/pitfalls.md', 'docs/old-gate.md'] }), /not found in docs\/pitfalls\.md/, 'a quote that sits in another listed doc is not found in its own Source')
    red(pgFile({ pitfalls: rows('Do not use alpha', Q.p2, Q.p3, Q.p4, Q.p5) }), /under 25 characters/, 'a short quote')
    red(pgFile({ pitfalls: rows(Q.p1, Q.p1, Q.p3, Q.p4, Q.p5) }), /used in two rows/, 'one quote twice')
    red(pgFile({ pitfalls: [`| docs/old-gate.md | ${PG_DOCS['docs/old-gate.md'].split('\n')[0]} | n |`, ...rows(Q.p2, Q.p3, Q.p4, Q.p5)] }), /Source docs\/old-gate\.md is not in Docs:/, 'a Source outside Docs:')
    red(pgFile({ docs: ['docs/recipe.md', 'docs/pitfalls.md', 'docs/old-gate.md'] }), /docs\/old-gate\.md[^\n]*no row quotes it/, 'a Docs: entry no row quotes')
    red(pgFile({ docs: ['docs/recipe.md', 'docs/pitfalls.md', 'docs/gone.md'] }), /docs\/gone\.md[^\n]*no root holds it/, 'a doc no root holds')
    red(pgFile({ docs: ['docs/pitfalls.md'], recipe: 'none, searched docs/pitfalls.md' }), /docs\/recipe\.md[^\n]*lists it for garment/, 'a doc the list names for this Type left out of Docs:')
    red(pgFile({ pitfalls: rows(Q.p1, Q.p2, Q.p3, Q.p4) }), /5 pitfall rows/, 'four pitfall rows')
    red(pgFile({ recipe: '' }), /no Recipe row/, 'no Recipe row')
    red(pgFile({ type: '' }).replace('Type: ', 'Typo: '), /Type:/, 'no Type')
    red(pgFile({ pitfalls: [`| docs/pitfalls.md | ${Q.p1} | |`, ...rows(Q.p2, Q.p3, Q.p4, Q.p5)] }), /no "Checked by"/, 'a quoted pitfall without Checked by')
    // a short list laid next to the pre-gate file is ignored; the root list still makes the file red
    p.put('gate/bikini/PREGATE-DOCS.md', '| Type | Doc | Laptop path |\n|---|---|---|\n| garment | docs/pitfalls.md | |\n')
    red(pgFile({ docs: ['docs/pitfalls.md'], recipe: 'none, searched docs/pitfalls.md' }), /docs\/recipe\.md[^\n]*lists it for garment/, 'the list beside the file does not shadow the root list')
  } finally { p.done() }
})

test('#689 test 3: none-rows and a project with no list file pass the plan, and the OK says the builder chose the docs', () => {
  const p = pgProject()
  try {
    const text = pgFile({ recipe: 'none, searched docs/recipe.md, docs/pitfalls.md', pitfalls: [`| docs/pitfalls.md | ${Q.p1} | contact.py number |`, `| docs/pitfalls.md | ${Q.p2} | contact.py number |`, 'none, searched docs/pitfalls.md', 'none, searched docs/old-gate.md', 'none, searched docs/old-gate.md'], docs: ['docs/recipe.md', 'docs/pitfalls.md'] })
    const r = pg(p, text.replace('Docs: docs/recipe.md, docs/pitfalls.md', 'Docs: docs/pitfalls.md'))
    assert.deepEqual(r.problems, [])
    assert.equal(r.noList, true)
    const cli = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs'), 'pregate', join(p.root, 'gate/bikini/PREGATE.md'), '--stage', 'plan', '--root', p.root], { encoding: 'utf8' })
    assert.equal(cli.status, 0, cli.stdout)
    assert.match(cli.stdout, /^OK pregate plan \(no PREGATE-DOCS\.md: the doc set was the builder's choice; no OWNER-REGRESSIONS\.md\)$/m, 'the OK line says the builder chose the docs')
  } finally { p.done() }
})

test('#689 test 4: a plan-OK file is red at the gate for each violation', () => {
  const p = pgProject({ list: LIST })
  const red = (text, re, msg) => assert.match(pg(p, text, 'gate').problems.join('\n'), re, msg)
  try {
    assert.deepEqual(pg(p, pgFile(), 'plan').problems, [], 'the same file passes the plan')
    red(pgFile({ tick: '' }), /not ticked/, 'unticked rows')
    red(pgFile({ score: 'Self-score: 4.5 (silhouette 5, contact 4)' }), /Self-score/, 'a self-score under 4.8')
    red(pgFile({ score: 'Self-score: 4.9' }), /Self-score[^\n]*rubric rows/, 'a self-score with no rows')
    red(pgFile({ views: ['front', 'back'] }), /no "left" view/, 'a garment with front and back only')
    p.put('gate/bikini/front.png', '')
    red(pgFile({ views: ['front', 'back', 'left', 'right', 'close chest'] }), /front[^\n]*(missing|empty)/, 'a view file of 0 bytes')
    red(pgFile({ type: 'scene', views: ['front', 'close up'] }), /non-pov/, 'a scene without a non-pov view')
  } finally { p.done() }
})

test('#689 test 5: a ticked file with a 4.8 self-score and five views passes the gate', () => {
  const p = pgProject({ list: LIST })
  try { assert.deepEqual(pg(p, pgFile(), 'gate').problems, []) } finally { p.done() }
})

test('#689 test 6: the hook refuses a hand-in without a passing pre-gate file of the right stage (Animator and Character TD only)', () => {
  const p = pgProject({ list: LIST })
  const env = { CLAUDE_SETUP_PROJECT_FILES: p.root }
  const gate = (stage) => `Pre-gate: ${stage} gate/bikini/PREGATE.md`
  const call = (tool, text, role = 'Character TD', extra = {}) => pregateMissing(tool, { text, ...extra }, role, env)
  const refused = (v, msg) => assert.match(v ?? '', /^rule-guard: .*pipeline-gates\.mjs pregate/s, msg)
  try {
    p.put('gate/bikini/PREGATE.md', pgFile())
    p.put('gate/bikini/PLAN-ONLY.md', pgFile({ tick: '', score: '' }))
    const plan = 'Pre-gate: plan gate/bikini/PLAN-ONLY.md'
    refused(call('mcp__hearthbot__post_message', 'Done: bikini is in gate/bikini/ (bikini.glb)'), 'Done: with no line')
    refused(call('mcp__hearthbot__post_message', 'Done: bikini is in gate/bikini/\nPre-gate: n/a, not needed here'), 'n/a never passes a hand-in')
    assert.equal(call('mcp__hearthbot__post_message', `Done: bikini is in gate/bikini/\n${gate('gate')}`), null, 'a passing gate file')
    refused(call('mcp__hearthbot__post_message', `Done: the piece is in gate/x/ (x.glb)\n${plan}`), 'a plan-stage file on Done: with no picture')
    assert.equal(call('mcp__hearthbot__message_coordinator', `Gate request: plan v2\n${plan}`), null, 'a plan to its gate')
    refused(call('mcp__hearthbot__message_coordinator', 'Gate request: plan v2\nPre-gate: n/a, no file yet'), 'n/a on a gate request')
    refused(call('mcp__hearthbot__message_thread', `Gate request: build\nfront.png\n${plan}`), 'a picture on a gate request needs the gate stage')
    assert.equal(call('mcp__hearthbot__message_thread', `Gate request: build\nfront.png\n${gate('gate')}`), null, 'a gate file with a picture')
    refused(call('mcp__hearthbot__post_message', 'Here is the result', 'Character TD', { attached_outputs: [{ kind: 'file', ref: '/mnt/project-files/x.png' }] }), 'an attachment with no line')
    assert.equal(call('mcp__hearthbot__message_coordinator', 'Which bone do you want for the strap?'), null, 'a question is no hand-in')
    refused(call('mcp__hearthbot__post_message', 'Done: scene is in gate/s/', 'Animator'), 'Animator Done: with no line')
    assert.equal(call('mcp__hearthbot__post_message', `Done: scene is in gate/s/\n${gate('gate')}`, 'Animator'), null, 'Animator with a passing file')
    for (const text of ['Done: x', 'Gate request: build\nfront.png', 'Done: x\nPre-gate: n/a, nothing']) assert.equal(call('mcp__hearthbot__post_message', text, 'Programmer'), null, `Programmer: ${text}`)
    assert.equal(pregateMissing('Bash', { command: 'echo Done: x' }, 'Character TD', env), null, 'other tools are not checked')
    // a red file names the command and the first three problems
    p.put('gate/bikini/RED.md', pgFile({ tick: '', score: 'Self-score: 3' }))
    const why = call('mcp__hearthbot__post_message', 'Done: x\nPre-gate: gate gate/bikini/RED.md')
    assert.match(why, /node scripts\/pipeline-gates\.mjs pregate gate\/bikini\/RED\.md --stage gate/)
    assert.ok(why.split('\n').filter((l) => /^\s*- /.test(l)).length <= 3)
  } finally { p.done() }
})

test('#689 test 7: the CLI exits 1 with the problem lines on a red file and prints OK pregate gate on a green one', () => {
  const p = pgProject({ list: LIST })
  const cli = join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs')
  try {
    p.put('gate/bikini/PREGATE.md', pgFile())
    const ok = spawnSync(process.execPath, [cli, 'pregate', join(p.root, 'gate/bikini/PREGATE.md'), '--stage', 'gate', '--root', p.root], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stdout)
    assert.match(ok.stdout, /^OK pregate gate \(no OWNER-REGRESSIONS\.md\)$/m)
    p.put('gate/bikini/PREGATE.md', pgFile({ tick: '' }))
    const bad = spawnSync(process.execPath, [cli, 'pregate', join(p.root, 'gate/bikini/PREGATE.md'), '--stage', 'gate', '--root', p.root], { encoding: 'utf8' })
    assert.equal(bad.status, 1)
    assert.match(bad.stdout, /^RED .*not ticked/m)
  } finally { p.done() }
})

test('#689 gate round 1: Docs: reads a comma list, bullets and plain path lines, each form on its own', () => {
  const p = pgProject({ list: LIST })
  try {
    const base = pgFile()
    const forms = {
      comma: base,
      bullets: base.replace('Docs: docs/recipe.md, docs/pitfalls.md', 'Docs:\n- docs/recipe.md\n- docs/pitfalls.md'),
      plain: base.replace('Docs: docs/recipe.md, docs/pitfalls.md', 'Docs:\ndocs/recipe.md\ndocs/pitfalls.md'),
      'plain after text': base.replace('Docs: docs/recipe.md, docs/pitfalls.md', 'Docs: docs/recipe.md\ndocs/pitfalls.md'),
    }
    for (const [name, text] of Object.entries(forms)) assert.deepEqual(pg(p, text).problems, [], name)
    // a plain list stops at the next field line: the path-less Self-score line is no doc
    assert.deepEqual(pg(p, forms.plain, 'gate').problems, [], 'plain lines end at the first heading or field line')
  } finally { p.done() }
})

test('#689 gate round 1: every tool the hook checks is in the installed PreToolUse matcher, and the process refuses a Character TD hand-in', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const hooks = JSON.parse(readFileSync(join(root, 'global/hooks/hooks.json'), 'utf8')).hooks.PreToolUse
  const cloud = hooks.find((h) => h.hooks.some((c) => /rule-guard\.mjs" pre-safety$/.test(c.command)))?.matcher ?? '' // #880: the plugin's rule-guard entry
  for (const f of ['install.mjs', 'global/hooks/hooks.json']) {
    const m = f === 'install.mjs' ? readFileSync(join(root, f), 'utf8').match(/RULE_PRE = ['"]([^'"]*propose_skills)['"]/)?.[1] ?? '' : cloud // the rule-guard entry (#876: one matcher shared by the safety and the form entry)
    for (const t of PREGATE_TOOL_NAMES) assert.ok(m.split('|').includes(t), `${f}: matcher lacks ${t}`)
  }
  const p = pgProject({ list: LIST })
  const script = join(root, 'global/rule-guard.mjs')
  const stamp = (id, role) => writeFileSync(sessionFile('role', id), role)
  const run = (id, tool, text) => spawnSync(process.execPath, [script, 'pre'], { input: JSON.stringify({ tool_name: tool, tool_input: { text }, session_id: id, cwd: root }), encoding: 'utf8', env: { ...process.env, CLAUDE_SETUP_PROJECT_FILES: p.root } })
  const td = `pg${process.pid}td`, prog = `pg${process.pid}prog`
  try {
    p.put('gate/bikini/PREGATE.md', pgFile({ tick: '' }))
    stamp(td, 'Character TD'); stamp(prog, 'Programmer')
    for (const tool of ['mcp__hearthbot__message_coordinator', 'mcp__hearthbot__message_thread']) {
      const r = run(td, tool, 'Gate request: plan v1\nPre-gate: n/a, no file')
      assert.equal(r.status, 2, `${tool}: ${r.stderr}`)
      assert.match(r.stderr, /pipeline-gates\.mjs pregate/)
      const ok = run(td, tool, 'Gate request: plan v1\nPre-gate: plan gate/bikini/PREGATE.md')
      assert.equal(ok.status, 0, `${tool} with a passing plan file: ${ok.stderr}`)
      assert.equal(run(prog, tool, 'Gate request: build\nfront.png\nPre-gate: n/a, a code PR').status, 0, `${tool}: a Programmer passes the whole chain untouched`)
    }
  } finally { p.done(); for (const id of [td, prog]) rmSync(sessionFile('role', id), { force: true }) }
})

// ---- #866 owner regression list: the shape check, the rows job, the rows block in the pre-gate check ----
import { ownerRows, ownerRowProblems } from '../global/asset-guard.mjs'
import { sessionFile } from '../global/rule-guard.mjs'
import { runOwnerRows } from './pipeline-gates.mjs'

const H12 = 'a1b2c3d4e5f6'
const ORH = '| ID | Date | Owner said | Source | Applies | Check | Ref | Old files | Status |\n|---|---|---|---|---|---|---|---|---|'
const orRow = (id, o = {}) => `| ${id} | ${o.date ?? '2026-11-10'} | ${o.said ?? '"characters stand in A-pose, they look floating"'} | ${o.source ?? 'https://claude.ai/code/x#cmsg_01ABC'} | ${o.applies ?? 'all'} | ${o.check ?? 'eye: feet touch the floor'} | ${o.ref ?? 'mira/approval/pose.png'} | ${o.old ?? H12} | ${o.status ?? 'active'} |`
const orList = (rows, scenes = '| s1 | none, no reference yet |') => ['## Rows', ORH, ...rows, '', '## Build scenes', '| Scene | Ref |', '|---|---|', scenes, ''].join('\n')
const GOOD = orList([orRow('OR-01'), orRow('OR-02', { check: 'cmd: node ok.mjs', ref: 'none, a number check', old: 'none, nothing replaced', applies: 'scene, build' })])
const red = (text, re, msg) => assert.ok(ownerRows(text).problems.some((p) => re.test(p)), `${msg}: ${JSON.stringify(ownerRows(text).problems)}`)

test('#866 G1.1: each shape fault is one problem that names the row', () => {
  red(orList([orRow('OR-01'), orRow('OR-01')]), /OR-01.*twice/i, 'doubled id')
  red(orList([orRow('OR-01', { old: 'some old file' })]), /OR-01.*Old files/, 'old files cell')
  red(orList([orRow('OR-01', { old: 'abc123' })]), /OR-01.*Old files/, 'hash under 12 characters')
  red(orList([orRow('OR-01', { source: 'in chat' })]), /OR-01.*Source/, 'no source link')
  red(orList([orRow('OR-01', { check: 'looks fine' })]), /OR-01.*Check/, 'check is neither cmd nor eye')
  red(orList([orRow('OR-01', { ref: 'somewhere/pic.png' })]), /OR-01.*Ref/, 'eye row ref outside approval/')
  red(orList([orRow('OR-01'), orRow('OR-03')]), /OR-02.*missing/i, 'deleted id between two others')
  red(orList([orRow('OR-01', { said: '"short"' })]), /OR-01.*Owner said/, 'his words under 15 characters')
  red(orList([orRow('OR-01', { applies: 'everywhere' })]), /OR-01.*Applies/, 'applies')
  red(orList([orRow('OR-01', { status: 'done' })]), /OR-01.*Status/, 'status')
  assert.equal(ownerRows(orList([orRow('OR-01'), orRow('OR-01')])).problems.filter((p) => /twice/i.test(p)).length, 1, 'one problem per fault')
})

test('#866 G1.2: a clean list parses with its counts and a list hash of 8 characters', () => {
  const r = ownerRows(GOOD + '')
  assert.deepEqual(r.problems, [])
  assert.equal(r.active.length, 2)
  assert.match(r.sha8, /^[0-9a-f]{8}$/)
  const withRetired = orList([orRow('OR-01'), orRow('OR-02', { status: 'retired https://claude.ai/x#cmsg_9' })])
  assert.deepEqual([ownerRows(withRetired).active.length, ownerRows(withRetired).retired.length], [1, 1])
  assert.notEqual(ownerRows(withRetired).sha8, r.sha8)
})

const orCli = join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs')
test('#866 G1.2/G1.3: the rows job prints the OK line; --run names the row whose command fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orrows-'))
  try {
    writeFileSync(join(dir, 'OWNER-REGRESSIONS.md'), GOOD)
    writeFileSync(join(dir, 'ok.mjs'), 'process.exit(0)')
    const ok = spawnSync(process.execPath, [orCli, 'rows', join(dir, 'OWNER-REGRESSIONS.md'), '--run', '--root', dir], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stdout)
    assert.match(ok.stdout, /^OK rows: 2 active, 0 retired, list [0-9a-f]{8}, 1 commands run$/m)
    writeFileSync(join(dir, 'OWNER-REGRESSIONS.md'), GOOD.replace('node ok.mjs', 'node nope.mjs'))
    const bad = spawnSync(process.execPath, [orCli, 'rows', join(dir, 'OWNER-REGRESSIONS.md'), '--run', '--root', dir], { encoding: 'utf8' })
    assert.equal(bad.status, 1)
    assert.match(bad.stdout, /^RED OR-02.*exit/m)
    const shapeOnly = spawnSync(process.execPath, [orCli, 'rows', join(dir, 'OWNER-REGRESSIONS.md')], { encoding: 'utf8' })
    assert.equal(shapeOnly.status, 0, 'without --run no command is executed')
    assert.match(shapeOnly.stdout, /^OK rows: 2 active, 0 retired, list [0-9a-f]{8}$/m, 'the shape check prints no commands count')
    assert.deepEqual(runOwnerRows(ownerRows(GOOD).active, dir, () => ({ status: 0 })), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

const blockOf = (rows, { list = ownerRows(GOOD).sha8, extra = '' } = {}) => `${extra}\nList: ${list}\n## Owner rows\n| ID | Verdict | Evidence |\n|---|---|---|\n${rows.join('\n')}\n`
const LISTED = ownerRows(GOOD)
const files = new Set(['mira/gate/front.png'])
const probs = (report, o) => ownerRowProblems(report, LISTED, { isFile: (p) => files.has(p), ...o })

test('#866 G1.4/G1.6: stage plan wants a line for every active row, open is fine, retired rows need none', () => {
  assert.ok(probs(blockOf(['| OR-01 | open | |']), { stage: 'plan', type: 'scene' }).some((p) => /OR-02.*no line/.test(p)))
  assert.deepEqual(probs(blockOf(['| OR-01 | open | |', '| OR-02 | open | |']), { stage: 'plan', type: 'scene' }), [])
  const r = ownerRows(orList([orRow('OR-01'), orRow('OR-02', { status: 'retired https://claude.ai/x#cmsg_9' })]))
  assert.deepEqual(ownerRowProblems(blockOf(['| OR-01 | open | |'], { list: r.sha8 }), r, { stage: 'plan', type: 'scene', isFile: () => true }), [])
})

test('#866 G1.5: stage gate is red on open, fail, a missing evidence file, a wrong n/a and a stale list', () => {
  const ok = ['| OR-01 | pass | mira/gate/front.png |', '| OR-02 | n/a: this garment has no scene to run in | |']
  assert.deepEqual(probs(blockOf(ok), { stage: 'gate', type: 'garment' }), [])
  const has = (rows, re, o) => assert.ok(probs(blockOf(rows, o?.b), { stage: 'gate', type: 'garment' }).some((p) => re.test(p)), rows.join('|'))
  has(['| OR-01 | open | |', ok[1]], /OR-01.*open/)
  has(['| OR-01 | fail | x |', ok[1]], /OR-01.*fail/)
  has(['| OR-01 | pass | mira/gate/missing.png |', ok[1]], /OR-01.*evidence/)
  has(['| OR-01 | n/a: not visible in this asset at all | |', ok[1]], /OR-01.*n\/a/)           // Applies: all, so it applies
  has(['| OR-01 | n/a: short | |', ok[1]], /OR-01.*n\/a/)
  has(ok, /List:.*older|stale/i, { b: { list: 'deadbeef' } })
  assert.ok(probs(ok.join('\n'), { stage: 'gate', type: 'garment' }).some((p) => /List:/.test(p)), 'no List: line is red')
  // a row whose Applies names other types may be n/a for this one
  assert.deepEqual(probs(blockOf(['| OR-01 | pass | mira/gate/front.png |', '| OR-02 | n/a: only scenes and builds run this command | |']), { stage: 'gate', type: 'garment' }), [])
})

test('#866: the report types (build never n/a, code passes eye rows as n/a, plan is a line per row)', () => {
  const eyeNa = ['| OR-01 | n/a: no picture in this result | |']
  const cmdPass = `| OR-02 | pass | OK rows: 2 active, 0 retired, list ${LISTED.sha8}, 1 commands run |`
  assert.deepEqual(probs(blockOf([...eyeNa, cmdPass]), { stage: 'gate', type: 'code' }), [])
  assert.ok(probs(blockOf([...eyeNa, '| OR-02 | open | |']), { stage: 'gate', type: 'code' }).some((p) => /OR-02/.test(p)))
  assert.ok(probs(blockOf([...eyeNa, '| OR-02 | pass | fine |']), { stage: 'gate', type: 'code' }).some((p) => /OR-02.*OK rows/.test(p)), 'a code PR cmd row quotes the rows --run OK line')
  assert.ok(probs(blockOf(['| OR-01 | pass | mira/gate/front.png |', '| OR-02 | n/a: only scenes and builds run it | |']), { stage: 'gate', type: 'build' }).some((p) => /OR-02.*n\/a/.test(p)), 'build: never n/a')
  assert.deepEqual(probs(blockOf(['| OR-01 | pass | mira/gate/front.png |', '| OR-02 | pass | OK |']), { stage: 'gate', type: 'build' }), [])
  assert.deepEqual(probs(blockOf(['| OR-01 | open | |', '| OR-02 | open | |']), { stage: 'gate', type: 'plan' }), [], 'plan: open is green')
  // the type may be named in the report: Type: of a pre-gate file or a Rows type: line
  assert.deepEqual(probs(blockOf([...eyeNa, cmdPass], { extra: 'Rows type: code' }), { stage: 'gate' }), [])
  assert.ok(probs(blockOf([...eyeNa, cmdPass]), { stage: 'gate' }).some((p) => /type/i.test(p)), 'no type anywhere is red')
})

test('#866 G1.4/G1.5: pregateCheck reads OWNER-REGRESSIONS.md from the first root only; no list says so', () => {
  const p = pgProject({ list: LIST })
  try {
    const plain = pg(p, pgFile())
    assert.equal(plain.noRows, true)
    assert.deepEqual(plain.problems, [])
    p.put('OWNER-REGRESSIONS.md', GOOD)
    const planRed = pg(p, pgFile())
    assert.equal(planRed.noRows, false)
    assert.ok(planRed.problems.some((x) => /OR-01.*no line/.test(x)), JSON.stringify(planRed.problems))
    const sha = ownerRows(GOOD).sha8
    const withRows = (v) => pgFile() + `\nList: ${sha}\n## Owner rows\n| ID | Verdict | Evidence |\n|---|---|---|\n${v.join('\n')}\n`
    assert.deepEqual(pg(p, withRows(['| OR-01 | open | |', '| OR-02 | open | |'])).problems, [])
    assert.ok(pg(p, withRows(['| OR-01 | open | |', '| OR-02 | open | |']), 'gate').problems.some((x) => /OR-01.*open/.test(x)))
    assert.deepEqual(pg(p, withRows(['| OR-01 | pass | gate/bikini/front.png |', '| OR-02 | n/a: only scenes and builds run this command | |']), 'gate').problems, [])
    p.put('OWNER-REGRESSIONS.md', orList([orRow('OR-01'), orRow('OR-01')]))
    assert.ok(pg(p, pgFile()).problems.some((x) => /twice/.test(x)), 'a list with a shape fault is red in the pre-gate check too')
  } finally { p.done() }
  const q = pgProject({ list: LIST })
  try {
    q.put('gate/bikini/PREGATE.md', pgFile())
    const r = spawnSync(process.execPath, [orCli, 'pregate', join(q.root, 'gate/bikini/PREGATE.md'), '--stage', 'plan', '--root', q.root], { encoding: 'utf8' })
    assert.match(r.stdout, /^OK pregate plan \(no OWNER-REGRESSIONS\.md\)$/m, r.stdout)
  } finally { q.done() }
})

test('#866 security: a pre-gate Type: wins over a Rows type: line, so a PREGATE.md cannot name itself plan to skip the gate', () => {
  const r = probs(blockOf(['| OR-01 | open | |', '| OR-02 | open | |'], { extra: 'Type: garment\nRows type: plan' }), { stage: 'gate' })
  assert.ok(r.some((x) => /OR-01.*open/.test(x)), JSON.stringify(r))
})

test('#866 gate r1 F1: a list with no ## Rows section, no header row, or rows outside it is not green', () => {
  const row = orRow('OR-01')
  const has = (text, re, msg) => assert.ok(ownerRows(text).problems.some((p) => re.test(p)), `${msg}: ${JSON.stringify(ownerRows(text).problems)}`)
  has('', /## Rows/, 'empty file')
  has(`## Owner rows\n${ORH}\n${row}\n`, /## Rows/, 'wrong heading')
  has(`## Rows\n${row}\n`, /header/i, 'no header row')
  has(`## Rows\n${ORH}\n### Characters\n${row}\n`, /outside/i, 'a sub-heading hides the rows')
  assert.deepEqual(ownerRows(`## Rows\n${ORH}\n`).problems, [], 'a header-only list is a fresh list')
})
test('#866 gate r1 F2/F6: a huge id gap is one problem fast; a missing first row is seen; Applies takes pre-gate types and build only', () => {
  const t = Date.now()
  const r = ownerRows(orList([orRow('OR-01'), orRow('OR-20261110')]))
  assert.ok(Date.now() - t < 1000 && r.problems.length < 5, `${r.problems.length} problems`)
  assert.ok(r.problems.some((p) => /missing between OR-01 and OR-20261110/.test(p)))
  red(orList([orRow('OR-02')]), /OR-01.*missing/, 'first row deleted')
  red(orList([orRow('OR-01', { applies: 'code, plan' })]), /OR-01.*Applies/, 'applies code')
})
test('#866 gate r1 F3: eye evidence is a picture or video file, not any file', () => {
  const t = new Set(['mira/gate/front.png', 'notes.txt', 'PREGATE.md'])
  for (const e of ['notes.txt', 'PREGATE.md']) assert.ok(ownerRowProblems(blockOf([`| OR-01 | pass | ${e} |`, '| OR-02 | n/a: only scenes and builds run this command | |']), LISTED, { stage: 'gate', type: 'garment', isFile: (x) => t.has(x) }).some((x) => /OR-01.*picture/.test(x)), e)
})
test('#866 gate r1 F4: a code report cannot n/a a cmd: row and must quote the OK rows line of the current list', () => {
  const eyeNa = '| OR-01 | n/a: no picture in this result | |'
  const c = (v) => probs(blockOf([eyeNa, v]), { stage: 'gate', type: 'code' })
  assert.ok(c('| OR-02 | n/a: only scenes and builds run this command | |').some((x) => /OR-02.*cmd/.test(x)))
  assert.ok(c('| OR-02 | pass | not run, no OK rows line |').some((x) => /OR-02/.test(x)))
  assert.ok(c(`| OR-02 | pass | OK rows: 2 active, 0 retired, list ${LISTED.sha8} |`).some((x) => /OR-02/.test(x)), 'the shape-check line has no commands count: nothing ran')
  assert.ok(c('| OR-02 | pass | OK rows: 2 active, 0 retired, list 00000000, 1 commands run |').some((x) => /OR-02/.test(x)), 'another list hash')
})
test('#866 gate r1 F5: a command may hold | when written \\|', () => {
  const r = ownerRows(orList([orRow('OR-01', { check: 'cmd: grep x f \\| wc -l', ref: 'none, number', old: 'none, nothing replaced' })]))
  assert.deepEqual(r.problems, [])
  assert.equal(r.active[0].check, 'cmd: grep x f | wc -l')
})

test('#866 gate r2: one cell-count fault is one problem (not an outside-row and a gap too), and names the \\| hint', () => {
  const r = ownerRows(orList([orRow('OR-01'), orRow('OR-02', { check: 'cmd: grep x f | wc -l', ref: 'none, n', old: 'none, n' }), orRow('OR-03')]))
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems))
  assert.match(r.problems[0], /OR-02.*cells needed.*\\\|/)
})

// #713 slice 3: `retired` finds the wording a decision ended in a project's plan, gate and handoff docs.
const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const retiredCli = (...a) => spawnSync(process.execPath, [join(REPO, 'scripts', 'pipeline-gates.mjs'), 'retired', ...a], { encoding: 'utf8' })
const OLD = 'every outfit needs a second fitting pass'
const retiredFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'retired-'))
  mkdirSync(join(dir, 'docs', '_archive'), { recursive: true })
  writeFileSync(join(dir, 'DECISIONS.md'), `- 2026-11-20 outfit check ended, https://claude.ai/code/card/x. Retired: "${OLD}"\n`)
  writeFileSync(join(dir, 'docs', 'PLAN.md'), `# Plan\n\nStep 4: ${OLD}.\n`)
  writeFileSync(join(dir, 'docs', 'HANDOFF.md'), `Open:\nstill true: ${OLD}\n`)
  writeFileSync(join(dir, 'docs', '_archive', 'old.md'), `${OLD}\n`)
  return dir
}
test('G3.1 retired: wording still in a plan and a handoff is RED with file and line, gone it is OK with counts', () => {
  const dir = retiredFixture()
  try {
    const r = retiredCli(join(dir, 'DECISIONS.md'), join(dir, 'docs'), '--rules', REPO)
    assert.equal(r.status, 1)
    assert.match(r.stdout, /RED .*PLAN\.md:3 still carries retired "every outfit needs a second fitting pass" \(decision 2026-11-20\)/)
    assert.match(r.stdout, /RED .*HANDOFF\.md:2 still carries retired/)
    assert.equal(r.stdout.match(/^RED .*still carries/gm).length, 2)
    writeFileSync(join(dir, 'docs', 'PLAN.md'), '# Plan\n')
    writeFileSync(join(dir, 'docs', 'HANDOFF.md'), 'Open: none\n')
    const ok = retiredCli(join(dir, 'DECISIONS.md'), join(dir, 'docs'), '--rules', REPO)
    assert.equal(ok.status, 0, ok.stdout)
    assert.match(ok.stdout, /^OK retired: 1 phrase\(s\), 2 file\(s\); rules .+, \d+ file\(s\)$/m)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('G3.2 retired: _archive and the decisions file are skipped; a wrapped, bold phrase is RED', () => {
  const dir = retiredFixture()
  try {
    writeFileSync(join(dir, 'docs', 'PLAN.md'), '# Plan\n')
    writeFileSync(join(dir, 'docs', 'HANDOFF.md'), 'x\n')
    assert.equal(retiredCli(join(dir, 'DECISIONS.md'), join(dir, 'docs'), '--rules', REPO).status, 0)
    writeFileSync(join(dir, 'docs', 'PLAN.md'), '# Plan\n\n**Every outfit needs**\na  *second* fitting `pass`\n')
    const r = retiredCli(join(dir, 'DECISIONS.md'), join(dir, 'docs'), '--rules', REPO)
    assert.equal(r.status, 1)
    assert.match(r.stdout, /PLAN\.md:3 still carries retired/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('G3.3 retired: a phrase that stands in a rule of claude-setup is RED; an empty --rules is RED', () => {
  const dir = mkdtempSync(join(tmpdir(), 'retired-rules-'))
  try {
    const phrase = (f, re) => readFileSync(join(REPO, f), 'utf8').match(re)[0]
    const adult = phrase('docs/character-workflow.md', /Adult rule: every figure is an adult woman \(18\+, age stated\)/)
    const skill = phrase('.claude/skills/storyteller/SKILL.md', /^[A-Za-z][^\n"*_`]{30,60}$/m)
    for (const [p, where] of [[adult, 'docs/character-workflow.md:'], [skill, '.claude/skills/storyteller/SKILL.md:']]) {
      writeFileSync(join(dir, 'D.md'), `- 2026-11-20 x. Retired: "${p}"\n`)
      const r = retiredCli(join(dir, 'D.md'), dir, '--rules', REPO)
      assert.equal(r.status, 1)
      assert.ok(r.stdout.includes(`is a standing rule (${where}`), r.stdout)
      assert.match(r.stdout, /it changes only by a PR to claude-setup/)
    }
    const empty = mkdtempSync(join(tmpdir(), 'empty-'))
    const e = retiredCli(join(dir, 'D.md'), dir, '--rules', empty)
    rmSync(empty, { recursive: true, force: true })
    assert.equal(e.status, 1)
    assert.match(e.stdout, /RED no standing rule files under/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('G3.4 retired: a phrase under 20 characters is RED naming the minimum; no Retired: line is OK with 0 phrases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'retired-short-'))
  try {
    writeFileSync(join(dir, 'D.md'), '- 2026-11-20 x. Retired: "too short"\n')
    const r = retiredCli(join(dir, 'D.md'), dir, '--rules', REPO)
    assert.equal(r.status, 1)
    assert.match(r.stdout, /RED .*"too short".*20 characters/)
    writeFileSync(join(dir, 'D.md'), '- 2026-11-20 nothing retired here\n')
    const ok = retiredCli(join(dir, 'D.md'), dir, '--rules', REPO)
    assert.equal(ok.status, 0)
    assert.match(ok.stdout, /^OK retired: 0 phrase\(s\)/m)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// #713 gate round 1: one failing-input test per checker rule.
const RPHRASE = 'every outfit needs a second fitting pass'
const rtmp = (setup) => { const d = mkdtempSync(join(tmpdir(), 'retired-r1-')); try { return setup(d) } finally { rmSync(d, { recursive: true, force: true }) } }
const rdec = (d, line = `- 2026-11-20 x. Retired: "${RPHRASE}"`) => { writeFileSync(join(d, 'DECISIONS.md'), `${line}\n`); return join(d, 'DECISIONS.md') }
test('R1.1 retired: a missing doc path, no doc path and a non-doc file are RED, never OK', () => rtmp((d) => {
  const dec = rdec(d)
  mkdirSync(join(d, 'docs'))
  writeFileSync(join(d, 'docs', 'PLAN.md'), `${RPHRASE}\n`)
  const typo = retiredCli(dec, join(d, 'dcos'), '--rules', REPO)
  assert.equal(typo.status, 1)
  assert.match(typo.stdout, /RED .*dcos: no such file or folder/)
  const mixed = retiredCli(dec, join(d, 'docs'), join(d, 'dcos'), '--rules', REPO)
  assert.match(mixed.stdout, /RED .*dcos: no such file or folder/)
  const none = retiredCli(dec, '--rules', REPO)
  assert.equal(none.status, 1)
  assert.match(none.stdout, /RED no doc or folder given/)
  writeFileSync(join(d, 'notes.txt'), `${RPHRASE}\n`)
  const txt = retiredCli(dec, join(d, 'notes.txt'), '--rules', REPO)
  assert.equal(txt.status, 1)
  assert.match(txt.stdout, /RED .*notes\.txt: not a \.md or \.json file/)
}))
test('R1.1b retired: phrases with zero files searched are RED; no decisions file and a folder as decisions file are RED lines', () => rtmp((d) => {
  const dec = rdec(d)
  mkdirSync(join(d, 'empty'))
  const z = retiredCli(dec, join(d, 'empty'), '--rules', REPO)
  assert.equal(z.status, 1)
  assert.match(z.stdout, /RED no doc file searched/)
  const nodec = retiredCli('--rules', REPO)
  assert.equal(nodec.status, 1)
  assert.match(nodec.stdout, /RED no decisions file given/)
  const folder = retiredCli(d, d, '--rules', REPO)
  assert.equal(folder.status, 1)
  assert.match(folder.stdout, /RED .*decisions file/)
  const missing = retiredCli(join(d, 'none.md'), d, '--rules', REPO)
  assert.equal(missing.status, 1)
  assert.match(missing.stdout, /RED .*none\.md: no such file/)
}))
test('R1.2 retired: several phrases on one line are all checked; an unclosed quote is RED', () => rtmp((d) => {
  mkdirSync(join(d, 'docs'))
  const dec = rdec(d, `- 2026-11-20 x. Retired: "some other long wording here ok"; "${RPHRASE}"`)
  writeFileSync(join(d, 'docs', 'PLAN.md'), `${RPHRASE}\n`)
  const r = retiredCli(dec, join(d, 'docs'), '--rules', REPO)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /PLAN\.md:1 still carries retired "every outfit needs a second fitting pass"/)
  const wrapped = rdec(d, `- 2026-11-20 x. Retired: "some other long wording here ok"; "every outfit needs\na second fitting pass"`)
  const w = retiredCli(wrapped, join(d, 'docs'), '--rules', REPO)
  assert.equal(w.status, 1)
  assert.match(w.stdout, /RED .*unclosed quote.*one line/)
}))
test('R1.3 retired: the decisions file itself is skipped when its folder is searched', () => rtmp((d) => {
  const dec = rdec(d)
  writeFileSync(join(d, 'PLAN.md'), `${RPHRASE}\n`)
  const r = retiredCli(dec, d, '--rules', REPO)
  assert.equal(r.stdout.match(/^RED .*still carries/gm).length, 1)
  assert.match(r.stdout, /PLAN\.md:1/)
  assert.doesNotMatch(r.stdout, /DECISIONS\.md:\d+ still carries/)
}))
test('R1.4 retired: archive and dot folders are skipped, .json is searched, other extensions are not', () => rtmp((d) => {
  const dec = rdec(d)
  for (const sub of ['archive', '.hidden', 'ok']) mkdirSync(join(d, 'docs', sub), { recursive: true })
  writeFileSync(join(d, 'docs', 'archive', 'a.md'), `${RPHRASE}\n`)
  writeFileSync(join(d, 'docs', '.hidden', 'a.md'), `${RPHRASE}\n`)
  writeFileSync(join(d, 'docs', 'ok', 'notes.txt'), `${RPHRASE}\n`)
  writeFileSync(join(d, 'docs', 'ok', 'keep.md'), 'fine\n')
  assert.equal(retiredCli(dec, join(d, 'docs'), '--rules', REPO).status, 0)
  writeFileSync(join(d, 'docs', 'ok', 'handoff.json'), JSON.stringify({ note: RPHRASE }))
  const r = retiredCli(dec, join(d, 'docs'), '--rules', REPO)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /handoff\.json:1 still carries/)
  assert.equal(r.stdout.match(/^RED .*still carries/gm).length, 1)
}))
test('R1.5 retired: Retired: with no quoted phrase is RED; --rules with no value is RED', () => rtmp((d) => {
  const dec = rdec(d, '- 2026-11-20 x. Retired: the old second fitting pass')
  writeFileSync(join(d, 'PLAN.md'), 'x\n')
  const r = retiredCli(dec, join(d, 'PLAN.md'), '--rules', REPO)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /RED decision 2026-11-20: "Retired:" names no "quoted phrase"/)
  const nv = retiredCli(dec, join(d, 'PLAN.md'), '--rules')
  assert.equal(nv.status, 1)
  assert.match(nv.stdout, /RED --rules needs the claude-setup root/)
}))
test('R1.6 retired: a decisions file that is itself a rule file is not a standing-rule hit', () => rtmp((d) => {
  mkdirSync(join(d, 'docs'), { recursive: true })
  const dec = join(d, 'docs', 'DECISIONS.md')
  writeFileSync(dec, `- 2026-11-20 x. Retired: "${RPHRASE}"\n`)
  writeFileSync(join(d, 'CLAUDE.md'), 'x\n')
  mkdirSync(join(d, '.claude', 'skills', 'operator'), { recursive: true })
  writeFileSync(join(d, '.claude', 'skills', 'operator', 'SKILL.md'), 'x\n')
  mkdirSync(join(d, 'other'))
  writeFileSync(join(d, 'other', 'PLAN.md'), 'fine\n')
  const r = retiredCli(dec, join(d, 'other'), '--rules', d)
  assert.equal(r.status, 0, r.stdout)
}))

// #713 gate round 2
test('R2.1 retired: a decisions file with CRLF line endings is read like LF', () => rtmp((d) => {
  mkdirSync(join(d, 'docs'))
  const dec = join(d, 'DECISIONS.md')
  writeFileSync(dec, `- 2026-11-20 x. Retired: "${RPHRASE}"\r\n- 2026-11-21 other\r\n`)
  writeFileSync(join(d, 'docs', 'PLAN.md'), `${RPHRASE}\n`)
  const r = retiredCli(dec, join(d, 'docs'), '--rules', REPO)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /PLAN\.md:1 still carries/)
}))
test('R2.2 retired: a phrase list that continues on the next line is RED', () => rtmp((d) => {
  mkdirSync(join(d, 'docs'))
  writeFileSync(join(d, 'docs', 'PLAN.md'), `${RPHRASE}\n`)
  for (const text of [`- 2026-11-20 x. Retired: "some other long wording here ok";\n  "${RPHRASE}"\n`, `- 2026-11-20 x. Retired: "some other long wording here ok",\n- more\n`, `- 2026-11-20 x. Retired: "some other long wording here ok"\n   "${RPHRASE}"\n`]) {
    const dec = join(d, 'DECISIONS.md')
    writeFileSync(dec, text)
    const r = retiredCli(dec, join(d, 'docs'), '--rules', REPO)
    assert.equal(r.status, 1, text)
    assert.match(r.stdout, /RED .*keep the Retired: phrases on one line/)
  }
}))
test('R2.3 retired: a --rules root without CLAUDE.md gives a RED or an OK, never a stack trace', () => rtmp((d) => {
  mkdirSync(join(d, 'docs'), { recursive: true }); mkdirSync(join(d, '.claude', 'skills', 'operator'), { recursive: true })
  writeFileSync(join(d, 'docs', 'a.md'), 'x\n'); writeFileSync(join(d, '.claude', 'skills', 'operator', 'SKILL.md'), 'x\n')
  const dec = rdec(d)
  writeFileSync(join(d, 'PLAN.md'), 'fine\n')
  const r = retiredCli(dec, join(d, 'PLAN.md'), '--rules', d)
  assert.equal(r.status, 0, r.stdout + r.stderr)
}))

// #910 G5.1: an asset names its base in STATUS.md (`Base: <id> <path> <sha12>`); a plan's `## Inputs` table is checked before work.
const { inputsProblems } = await import('./pipeline-gates.mjs')
const { manifest } = await import('./build-id.mjs')
const { createHash: hash910 } = await import('node:crypto')
const sha12 = (s) => hash910('sha256').update(s).digest('hex').slice(0, 12)
const INPUTS_PLAN = '# Plan: top fit\n## Inputs\n| Input | Base it must sit on |\n|---|---|\n| `lib/clothes/CL_top` | BT_female |\n## Steps\n'
const inputsRoot = () => {
  const d = mkdtempSync(join(tmpdir(), 'inputs-'))
  mkdirSync(join(d, 'lib', 'bases'), { recursive: true }); mkdirSync(join(d, 'lib', 'clothes', 'CL_top'), { recursive: true })
  writeFileSync(join(d, 'lib', 'bases', 'body.blend'), 'body v2')
  writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), `State: approved\nBase: BT_female lib/bases/body.blend ${sha12('body v2')}\nNext: none\n`)
  return d
}
test('#910 G5.1: inputs check is green when every input sits on the base the plan names, at its current hash', () => {
  const d = inputsRoot()
  try { assert.deepEqual(inputsProblems(INPUTS_PLAN, d), []) } finally { rmSync(d, { recursive: true, force: true }) }
})
test('#910 G5.1: a base that changed since the asset was built is red and names the input', () => {
  const d = inputsRoot()
  try {
    writeFileSync(join(d, 'lib', 'bases', 'body.blend'), 'body v3')
    assert.match(inputsProblems(INPUTS_PLAN, d).join('\n'), /CL_top.*BT_female.*now [0-9a-f]{12}.*says [0-9a-f]{12}/)
    assert.match(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '| BT_male |'), d).join('\n'), /CL_top.*sits on BT_female.*plan needs BT_male/)
  } finally { rmSync(d, { recursive: true, force: true }) }
})
test('#910 G5.1: a missing Base: line, a missing input and a missing base file are each red, one line per file', () => {
  const d = inputsRoot()
  try {
    const plan = INPUTS_PLAN.replace('## Steps', '| lib/clothes/CL_gone | BT_female |\n## Steps')
    const two = inputsProblems(plan, d)
    assert.equal(two.length, 1); assert.match(two[0], /CL_gone.*not found/)
    writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), 'State: approved\n')
    assert.match(inputsProblems(INPUTS_PLAN, d).join('\n'), /CL_top.*no `Base: <id> <path> <sha12>` line/)
    writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), 'Base: BT_female lib/bases/gone.blend 0123456789ab\n')
    assert.match(inputsProblems(INPUTS_PLAN, d).join('\n'), /CL_top.*gone\.blend not found/)
    assert.match(inputsProblems('# Plan\n## Steps\n', d).join('\n'), /no `## Inputs` table/)
    assert.match(inputsProblems('# Plan\n## Inputs\n| Input | Base it must sit on |\n|---|---|\n', d).join('\n'), /no rows/)
  } finally { rmSync(d, { recursive: true, force: true }) }
})
test('#910 G5.1: a base folder is hashed with build-id manifest; the CLI prints one RED per file and exits 1', () => {
  const d = inputsRoot()
  try {
    writeFileSync(join(d, 'PLAN.md'), INPUTS_PLAN)
    const cli = () => spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'pipeline-gates.mjs'), 'inputs', join(d, 'PLAN.md'), '--root', d], { encoding: 'utf8' })
    let r = cli()
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /OK inputs: 1 input/)
    writeFileSync(join(d, 'lib', 'bases', 'body.blend'), 'body v3')
    r = cli()
    assert.equal(r.status, 1); assert.match(r.stdout, /^RED .*CL_top/m)
    mkdirSync(join(d, 'lib', 'bases', 'rig')); writeFileSync(join(d, 'lib', 'bases', 'rig', 'a.txt'), 'a')
    const id = manifest(join(d, 'lib', 'bases', 'rig')).id
    writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), `Base: BT_female lib/bases/rig ${id}\n`)
    assert.deepEqual(inputsProblems(INPUTS_PLAN, d), [])
    writeFileSync(join(d, 'lib', 'bases', 'rig', 'b.txt'), 'b')
    assert.match(inputsProblems(INPUTS_PLAN, d).join('\n'), /CL_top.*BT_female.*now [0-9a-f]{12}.*says/, 'a file added to a base folder is stale')
    writeFileSync(join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md'), `Base: BT_male lib/bases/rig ${id}\nBase: BT_female lib/bases/body.blend ${sha12('body v3')}\n`)
    assert.deepEqual(inputsProblems(INPUTS_PLAN, d), [], 'an asset on several bases: the Base: line of the plan\'s base counts (gate O1)')
  } finally { rmSync(d, { recursive: true, force: true }) }
})
test('#910 review: an empty base cell is red; dressed cells, upper-case hex, a backticked path and a ## Inputs: heading read as meant', () => {
  const d = inputsRoot()
  try {
    assert.match(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '| |'), d).join('\n'), /CL_top: the plan names no base/)
    assert.match(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '|'), d).join('\n'), /the plan names no base/)
    assert.match(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '| <base id> |'), d).join('\n'), /the plan names no base/)
    assert.deepEqual(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '| **BT_female** |'), d), [])
    assert.deepEqual(inputsProblems(INPUTS_PLAN.replace('| BT_female |', '| `BT_female` (v2) |'), d), [])
    assert.deepEqual(inputsProblems(INPUTS_PLAN.replace('## Inputs', '## Inputs:'), d), [])
    assert.deepEqual(inputsProblems(INPUTS_PLAN.replace('## Inputs\n', '## Inputs\n### note\n'), d), [])
    const st = join(d, 'lib', 'clothes', 'CL_top', 'STATUS.md')
    writeFileSync(st, `Base: BT_female lib/bases/body.blend ${sha12('body v2').toUpperCase()}\n`)
    assert.deepEqual(inputsProblems(INPUTS_PLAN, d), [])
    writeFileSync(st, `Base: BT_female \`lib/bases/body.blend\` ${sha12('body v2')}\n`)
    assert.deepEqual(inputsProblems(INPUTS_PLAN, d), [])
  } finally { rmSync(d, { recursive: true, force: true }) }
})

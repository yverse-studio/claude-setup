import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { measure, compare, capProblems, byteProblems, BYTE_FILES, freezeBytes } from './rule-budget.mjs'

const guards = { 'test scripts/x.test.mjs': 1, 'hook global/h.mjs': 1, 'deny Bash(rm *)': 1 }
const has = (kind, target) => `${kind} ${target}` in guards

test('counts never/must/always and "no ... without" lines; skips headings, code fences, plain prose', () => {
  const text = ['# Never a rule heading', '', '- Never push to main.', '- A hard', '  wrapped line must count once.', '- Plain sentence.', '```', 'always in code', '```', '- No deploy without a gate.'].join('\n')
  const m = measure([['a.md', text]], has)
  assert.equal(m.perFile['a.md'], 3)
  assert.equal(m.total, 3)
})

test('a rule line with a [guard: ...] naming an existing file is not counted; a missing file is a problem', () => {
  const ok = measure([['a.md', '- Never skip a test. [guard: test scripts/x.test.mjs]']], has)
  assert.equal(ok.total, 0)
  assert.deepEqual(ok.badGuards, [])
  const bad = measure([['a.md', '- Never skip a test. [guard: test scripts/gone.test.mjs]']], has)
  assert.equal(bad.total, 1)
  assert.equal(bad.badGuards.length, 1)
  assert.match(compare(bad, { perFile: { 'a.md': 1 } }).join('\n'), /scripts\/gone\.test\.mjs/)
})

test('deny/ask/hook guards count like check.mjs reads them; a json file or a loose path is no guard', () => {
  assert.equal(measure([['a.md', '- Never rm. [guard: deny Bash(rm *)]\n- Never x. [guard: hook global/h.mjs, `Threads:` line]']], has).total, 0)
  assert.equal(measure([['a.md', '- Never x. [guard: test config/rule-budget.json]']], has).total, 1)
  assert.equal(measure([['a.md', '- Never x. [guard: hook h.mjs]']], has).total, 1)
})

test('the budget is a ratchet: a file that fell below its budget or vanished fails until --freeze', () => {
  const base = { perFile: { 'a.md': 3, 'gone.md': 1 } }
  const out = compare(measure([['a.md', '- Never a.\n- Always b.']], has), base).join('\n')
  assert.match(out, /a\.md: fell to 2 from 3.*--freeze/)
  assert.match(out, /gone\.md: fell to 0 from 1/)
})

test('a new unguarded rule line fails, a new file starts at zero', () => {
  const base = { perFile: { 'a.md': 2 } }
  const grown = measure([['a.md', '- Never a.\n- Always b.\n- Must c.']], has)
  assert.match(compare(grown, base).join('\n'), /a\.md.*3.*2|a\.md: 1 new/)
  assert.deepEqual(compare(measure([['a.md', '- Never a.\n- Always b.']], has), base), [])
  assert.match(compare(measure([['new.md', '- Never a.']], has), base).join('\n'), /new\.md/)
})

test('the repo itself is within its frozen baseline', () => {
  const out = execFileSync('node', ['scripts/rule-budget.mjs'], { encoding: 'utf8' })
  assert.match(out, /^rule budget: \d+ unguarded rule lines/)
})

test('rewording a rule to dodge never/must/always is not a cut: a fall needs the wide prohibition count to fall too', () => {
  const before = '- Never rename a body.\n- Always back up.'
  const base = { perFile: { 'a.md': 2 }, wide: { 'a.md': 2 } }
  assert.equal(compare(measure([['a.md', before]], has), base).length, 0)
  const reworded = compare(measure([['a.md', '- Do not rename a body.\n- Always back up.']], has), base).join('\n')
  assert.match(reworded, /a\.md: fell to 1 from 2 but .* fell only 0 \(need 1\).*rewording is not a cut/)
  const deleted = compare(measure([['a.md', '- Always back up.']], has), base).join('\n')
  assert.match(deleted, /a\.md: fell to 1 from 2; lock the gain in/)
  assert.doesNotMatch(deleted, /rewording/)
})

test('a bogus guard tag hides nothing from the wide count', () => {
  const m = measure([['a.md', '- Do not rename a body. [guard: none]\n- Do not x. [guard: test scripts/x.test.mjs]']], has)
  assert.equal(m.wide['a.md'], 1)
  const gone = measure([['a.md', '- Do not rename a body. [guard: test scripts/gone.test.mjs]']], has)
  assert.equal(gone.wide['a.md'], 1)
})

test('a baseline without wide does not block a fall; the frozen baseline carries wide', () => {
  assert.match(compare(measure([['a.md', '- Never a.']], has), { perFile: { 'a.md': 2 } }).join('\n'), /fell to 1 from 2; lock the gain in/)
  const out = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  assert.ok(out.wide && Object.keys(out.wide).length > 0)
})

// S11b (#553): CLAUDE.md is a boot file; its byte cap sits in the frozen baseline and CI fails above it.
test('capProblems: CLAUDE.md over the frozen byte cap is a problem, at or under it is not, no cap means none', () => {
  assert.deepEqual(capProblems('x'.repeat(3500), { claudeMdMaxBytes: 3500 }), [])
  assert.match(capProblems('x'.repeat(3501), { claudeMdMaxBytes: 3500 }).join('\n'), /CLAUDE\.md is 3501 bytes, cap 3500/)
  assert.match(capProblems('é'.repeat(2000), { claudeMdMaxBytes: 3500 }).join('\n'), /4000 bytes/, 'bytes, not characters')
  assert.deepEqual(capProblems('x'.repeat(9999), { perFile: {} }), [])
})

test('the frozen baseline holds the cap and CLAUDE.md in this repo is at or under it', () => {
  const base = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  assert.equal(base.claudeMdMaxBytes, 3500)
  assert.deepEqual(capProblems(readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8'), base), [])
})

test('the frozen baseline carries the topic-claim keys and --freeze keeps them', () => {
  const base = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  assert.ok(base.topics && Array.isArray(base.topicAllow))
  assert.match(readFileSync(new URL('./rule-budget.mjs', import.meta.url), 'utf8'), /was\.topics[\s\S]*was\.topicAllow/)
})

// #877: guards and the big boot docs have a byte budget too (rule-guard grew 40 % in 14 days); CI fails above it.
test('byteProblems: a file over its budget fails, at or under passes, an unbudgeted guard fails', () => {
  const base = { maxBytes: { 'global/rule-guard.mjs': 1000, 'docs/TEAMS.md': 500 } }
  assert.deepEqual(byteProblems({ 'global/rule-guard.mjs': 1000, 'docs/TEAMS.md': 10 }, base), [])
  assert.match(byteProblems({ 'global/rule-guard.mjs': 1001, 'docs/TEAMS.md': 10 }, base).join('\n'), /global\/rule-guard\.mjs is 1001 bytes, budget 1000/)
  assert.match(byteProblems({ 'global/new-guard.mjs': 5 }, base).join('\n'), /global\/new-guard\.mjs has no byte budget/)
  assert.deepEqual(byteProblems({ 'docs/TEAMS.md': 9999 }, {}), [], 'no budget block, no check')
})

test('BYTE_FILES covers every guard script and TEAMS, MAP and gate.md; the frozen budget holds them all', () => {
  const base = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  for (const f of ['global/rule-guard.mjs', 'docs/TEAMS.md', 'docs/MAP.md', '.claude/skills/operator/gate.md']) assert.ok(BYTE_FILES().includes(f), f)
  for (const f of BYTE_FILES()) assert.ok(base.maxBytes?.[f] >= readFileSync(new URL(`../${f}`, import.meta.url)).length, f)
})

test('#907 G2.2: the Project Manager playbook has a byte budget under 9 KB and stays inside it', () => {
  const f = '.claude/skills/operator/roles/project-manager.md'
  const base = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  assert.ok(BYTE_FILES().includes(f), 'BYTE_FILES lists the playbook')
  assert.ok(base.maxBytes[f] <= 9216, String(base.maxBytes[f]))
})

// #913 G8: a paragraph of a capped doc that carries a [guard: ...] tag and is over 600 B is counted with its bytes; count and bytes only fall.
const para = (n) => `${'x'.repeat(n)} [guard: test scripts/x.test.mjs]`
test('#913 G8.1: guarded paragraphs over 600 B are counted per doc and may only fall', () => {
  const m = measure([['a.md', [para(700), '', para(100), '', 'x'.repeat(900), '', '```', para(900), '```'].join('\n')]], has)
  assert.deepEqual(m.guardedLong['a.md'], { count: 1, bytes: Buffer.byteLength(para(700)) })
  const base = { perFile: {}, guardedLong: { 'a.md': { count: 1, bytes: 2000 } } }
  assert.deepEqual(compare(m, { ...base, guardedLong: { 'a.md': { count: 1, bytes: Buffer.byteLength(para(700)) } } }), [])
  const grown = compare(measure([['a.md', [para(700), '', para(650)].join('\n')]], has), base).join('\n')
  assert.match(grown, /a\.md: 2 guarded paragraphs over 600 B \(\d+ B\), budget 1 \(2000 B\)/)
  assert.match(compare(measure([['a.md', para(2100)]], has), base).join('\n'), /a\.md: 1 guarded paragraphs over 600 B \(2\d{3} B\), budget 1 \(2000 B\)/)
  assert.match(compare(m, base).join('\n'), /a\.md: guarded paragraphs fell to 1 \(\d+ B\) from 1 \(2000 B\); lock the gain in/)
  assert.match(compare(measure([['new.md', para(700)]], has), base).join('\n'), /new\.md: 1 guarded paragraphs over 600 B .*budget 0 \(0 B\)/)
  assert.deepEqual(compare(measure([['a.md', para(700)]], has), { perFile: {} }), [], 'a baseline without guardedLong checks nothing')
})

test('#913 G8.2: gate.md is 3 KB under its start, its guarded paragraphs fell below 9 / 21,784 B, its cap fell with it', () => {
  const base = JSON.parse(readFileSync(new URL('../config/rule-budget.json', import.meta.url), 'utf8'))
  const f = '.claude/skills/operator/gate.md'
  const size = readFileSync(new URL(`../${f}`, import.meta.url)).length
  assert.ok(size <= 43861 - 3072, `gate.md ${size} B`)
  assert.ok(base.maxBytes[f] <= 44032 - (43861 - size) && base.maxBytes[f] >= size, `cap ${base.maxBytes[f]}: fell by the bytes removed`)
  assert.ok(base.guardedLong[f].count < 9 && base.guardedLong[f].bytes < 21784, JSON.stringify(base.guardedLong[f]))
})

test('#913 gate r1 fix 5: --freeze keeps an existing lower byte cap the file fits in, never rounds it up', () => {
  assert.deepEqual(freezeBytes({ 'gate.md': 40508 }, { 'gate.md': 40679 }), { 'gate.md': 40679 })
  assert.deepEqual(freezeBytes({ 'gate.md': 40508 }, { 'gate.md': 44032 }), { 'gate.md': 40960 }, 'a shrunk file still lowers a looser cap')
  assert.deepEqual(freezeBytes({ 'gate.md': 41000 }, { 'gate.md': 40679 }), { 'gate.md': 41984 }, 'a raise on purpose rounds up')
  assert.deepEqual(freezeBytes({ 'new.mjs': 100 }, {}), { 'new.mjs': 1024 })
  assert.match(readFileSync(new URL('./rule-budget.mjs', import.meta.url), 'utf8'), /maxBytes: freezeBytes\(byteSizes\(\), was\.maxBytes\)/)
})

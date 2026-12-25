// #870 slice 5 of the owner-regressions plan (#865): an unchecked build says UNCHECKED in its title.
// Gate goals G5.1 to G5.3; each was red on main (no build-title.js, no build-id.mjs, no build_check.rpy).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { manifest } from './build-check.mjs'
import { manifest as idManifest } from './build-id.mjs'
import { writeScaffold, packageJson } from './new-project.mjs'

const WEB = new URL('../mods/setup-skills/skills/publish/templates/new-game/', import.meta.url)
const RENPY = new URL('../docs/renpy-template/', import.meta.url)

// The web compare is a classic script (public/build-title.js); read it the way the page does.
function webTitle() {
  const src = readFileSync(new URL('public/build-title.js', WEB), 'utf8')
  const box = {}
  new Function('window', src)(box)
  return box.buildTitle
}

test('G5.1 web template: no stamp is UNCHECKED, a stamp naming the build is clean, a changed build is UNCHECKED again', () => {
  const title = webTitle()
  assert.equal(typeof title, 'function')
  assert.equal(title('blob', 'aaa111aaa111', null), 'blob UNCHECKED')
  assert.equal(title('blob', 'aaa111aaa111', { build: 'aaa111aaa111' }), 'blob')
  assert.equal(title('blob', 'bbb222bbb222', { build: 'aaa111aaa111' }), 'blob UNCHECKED', 'a play file changed, the build was rebuilt, the stamp is old')
  assert.equal(title('blob', '', { build: '' }), 'blob UNCHECKED', 'no build id is never checked')
  assert.equal(title('blob', 'aaa111aaa111', { report: 'x' }), 'blob UNCHECKED')
})

test('G5.1 the scaffold ships the unchecked title, the id step and the compare script', () => {
  const dir = mkdtempSync(join(tmpdir(), 'np-title-'))
  try {
    writeScaffold(dir, { name: 'blob', d1: false, kind: 'game' })
    const html = readFileSync(join(dir, 'index.html'), 'utf8')
    assert.ok(html.includes('<title>blob UNCHECKED</title>'), 'the static title is the unchecked one')
    const js = readFileSync(join(dir, 'public/build-title.js'), 'utf8')
    assert.ok(html.includes('/build-title.js') && js.includes('build-id.txt') && js.includes('build-check.json'))
    assert.ok(existsSync(join(dir, 'public/build-title.js')) && existsSync(join(dir, 'scripts/build-id.mjs')))
    assert.match(packageJson({ name: 'blob', d1: false, kind: 'game' }).scripts.build, /node scripts\/build-id\.mjs dist --write dist\/build-id\.txt$/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the build id the template writes is the id build-check.mjs stamps (one algorithm), and build-id.txt does not change it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'np-id-'))
  try {
    mkdirSync(join(dir, 'dist/assets'), { recursive: true })
    writeFileSync(join(dir, 'dist/index.html'), 'x'); writeFileSync(join(dir, 'dist/assets/a.js'), 'y')
    const r = spawnSync(process.execPath, [new URL('build-id.mjs', import.meta.url).pathname, join(dir, 'dist'), '--write', join(dir, 'dist/build-id.txt')], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const id = readFileSync(join(dir, 'dist/build-id.txt'), 'utf8').trim()
    assert.match(id, /^[0-9a-f]{12}$/)
    assert.equal(id, manifest(join(dir, 'dist')).id)
    assert.equal(id, idManifest(join(dir, 'dist')).id)
    writeFileSync(join(dir, 'dist/a2.js'), 'z')
    assert.notEqual(idManifest(join(dir, 'dist')).id, id, 'a changed build has a new id')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// The Ren'Py compare sits between two marker lines in build_check.rpy so a test can run it alone.
function renpyCompare() {
  const rpy = readFileSync(new URL('build_check.rpy', RENPY), 'utf8')
  const m = rpy.match(/# compare begin\n([\s\S]*?)# compare end/)
  assert.ok(m, 'build_check.rpy has a # compare begin / # compare end block')
  return m[1].replace(/^    /gm, '')
}
function runCompare(py) {
  const r = spawnSync('python3', ['-I', '-c', `${renpyCompare()}\n${py}`], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

test('G5.2 Ren\'Py template: build_check.rpy names its files and the compare passes the three states', () => {
  const rpy = readFileSync(new URL('build_check.rpy', RENPY), 'utf8')
  for (const word of ['build-id.txt', 'build-check.json', 'UNCHECKED', 'window_title']) assert.ok(rpy.includes(word), `build_check.rpy names ${word}`)
  assert.equal(runCompare('print(build_check_title("Blob", "aaa111aaa111", None))'), 'Blob UNCHECKED')
  assert.equal(runCompare('print(build_check_title("Blob", "aaa111aaa111", {"build": "aaa111aaa111"}))'), 'Blob')
  assert.equal(runCompare('print(build_check_title("Blob", "bbb222bbb222", {"build": "aaa111aaa111"}))'), 'Blob UNCHECKED')
  assert.equal(runCompare('print(build_check_title("Blob", "", {"build": ""}))'), 'Blob UNCHECKED')
})

test('the Ren\'Py doc has the install line with the build id step', () => {
  const doc = readFileSync(new URL('../docs/renpy.md', import.meta.url), 'utf8')
  assert.ok(/build_check\.rpy/.test(doc) && /build-id\.mjs/.test(doc) && /build-check\.mjs check .*--build/.test(doc))
})

test('a Ren\'Py run writes log.txt and game/saves into the build: the id stays the same (gate round 1, fix 1)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'np-run-'))
  try {
    mkdirSync(join(dir, 'game'), { recursive: true })
    writeFileSync(join(dir, 'game/script.rpyc'), 'x')
    const before = idManifest(dir).id
    writeFileSync(join(dir, 'game/build-id.txt'), `${before}\n`)
    for (const f of ['log.txt', 'traceback.txt', 'errors.txt']) writeFileSync(join(dir, f), 'run')
    mkdirSync(join(dir, 'game/saves'), { recursive: true }); mkdirSync(join(dir, 'game/cache'), { recursive: true })
    writeFileSync(join(dir, 'game/saves/1-1.save'), 's'); writeFileSync(join(dir, 'game/cache/bytecode.rpyb'), 'c')
    assert.equal(idManifest(dir).id, before)
    assert.equal(manifest(dir).id, before)
    writeFileSync(join(dir, 'game/new.rpyc'), 'y')
    assert.notEqual(idManifest(dir).id, before, 'a real game file still changes the id')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('npm run play and shots rebuild with vite, which empties dist/: serve() writes build-id.txt again (gate round 1, fix 2)', () => {
  const lib = readFileSync(new URL('scripts/lib.mjs', WEB), 'utf8')
  const build = lib.indexOf("['vite', 'build']"), id = lib.indexOf("'scripts/build-id.mjs', 'dist', '--write', 'dist/build-id.txt'"), preview = lib.indexOf("'preview'")
  assert.ok(build > 0 && id > build && preview > id, 'the id step sits between the vite build and the preview server')
})

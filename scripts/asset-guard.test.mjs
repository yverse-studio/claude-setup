// The archivist-files check (global/asset-guard.mjs), moved out of scripts/guards.test.mjs with its code (#1034). The other checks of that file have their own tests:
// scripts/pipeline-gates.test.mjs (pregate, owner rows), scripts/build-check.test.mjs, scripts/owner-correction.test.mjs.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as asset from '../global/asset-guard.mjs'
import { seen } from './guard-seen.mjs'

const archivistFiles = seen('archivist-files', asset.archivistFiles, (role, cwd) => ({ role, cwd }))

test('rule-guard: an Archivist thread documents, it does not file references', async () => {
  const a = (tool, input) => archivistFiles(tool, input, 'Archivist\n')
  for (const command of ['mv /mnt/project-files/uploads/a.jpg /mnt/project-files/refs/aussehen/', 'Copy-Item a.png C:\\Users\\Claude\\Documents\\reference\\06\\', 'cp a.png refs/x/', // path-lint: fixture
    'cp a.png Referenzen/', 'tar xf a.tar -C refs/', 'curl -o refs/a.png https://a.b/a.png', 'cp a.png ./refs', 'cp a.png reference-images/', 'ln -s /x/a.png refs/a.png', 'cp a.png refs/heads/x.png', 'mv a.png refs/tags/', 'cd /x && cp a.png refs/', 'cp -t refs/ a.png', 'robocopy . refs\\ a.png', 'curl -sLo refs/a.png https://x/y.png', 'curl https://x/y.png > refs/a.png', 'git mv a.png refs/a.png']) assert.match(a('Bash', { command }) ?? '', /laptop lane/, command)
  assert.match(a('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }) ?? '', /laptop lane/)
  assert.equal(a('Write', { file_path: '/mnt/project-files/refs/README.md' }), null)
  assert.equal(a('Edit', { file_path: '/mnt/project-files/PROVEN.md' }), null)
  assert.equal(a('Bash', { command: 'rm /mnt/project-files/_tmp/old.blend' }), null)
  for (const command of ['git mv docs/refs/a.md docs/refs/b.md', 'curl -sL https://raw.githubusercontent.com/o/r/refs/heads/main/scripts/a.mjs', 'curl -s https://api.github.com/repos/o/r/git/refs/heads/main',
    'git push origin refs/heads/x && cp a.py scripts/', 'tar czf /backup/refs-2026-11.tgz refs/', 'cp README.md refs', 'cp refs/a.png /backup/', 'grep -rn "cp " docs/refs/', 'grep -rln move refs/', 'rg -n "copy" refs', 'git commit -m "docs: copy the pose list to refs/"',
    'gh pr create --title "docs: move refs index" --body "cp a refs/"', 'rsync -a refs/ /mnt/backup/refs/', 'cp -r refs /mnt/backup/refs', 'ls refs/ > refs/INDEX.md']) assert.equal(a('Bash', { command }), null, command)
  assert.equal(archivistFiles('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }, 'Animator'), null)
  assert.equal(archivistFiles('Write', { file_path: '/mnt/project-files/refs/posen/x.png' }, null), null)
})

test('rule-guard: an Archivist thread leaves approval/ alone', async () => {
  const a = (tool, input) => archivistFiles(tool, input, 'Archivist\n')
  for (const command of ['rm -rf lib/characters/CH_yumeka/approval', 'rm lib/characters/CH_yumeka/approval/A.png', 'mv lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'Remove-Item lib\\characters\\CH_otonari\\approval\\A.png', 'cd x && rm approval/B.png', 'git rm lib/characters/CH_yumeka/approval/A.png', 'git mv lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'truncate -s 0 approval/A.png', 'mv -t /tmp/x approval/A.png', 'Move-Item -Destination out\\x -Path approval\\A.png', 'rm approval/_superseded/../A.png', 'mv approval/A.png x/approval/_superseded/../']) assert.match(a('Bash', { command }) ?? '', /approval\//, command)
  assert.match(a('Write', { file_path: 'lib/characters/CH_yumeka/approval/A.png' }) ?? '', /approval\//)
  for (const command of ['cp lib/characters/CH_yumeka/approval/A.png /tmp/x/', 'ls lib/characters/CH_yumeka/approval/', 'mv a.png lib/characters/CH_yumeka/approval/_superseded/', 'mv lib/characters/CH_yumeka/approval/A.png lib/characters/CH_yumeka/approval/_superseded/', 'rm /tmp/approvals.txt', 'mv -t x/approval/_superseded approval/A.png']) assert.equal(a('Bash', { command }), null, command)
  assert.equal(a('Edit', { file_path: 'lib/characters/CH_yumeka/approval/INDEX.md' }), null)
  assert.equal(archivistFiles('Write', { file_path: 'x/approval/A.png' }, 'Animator'), null)
})

// #700: the images yskills chose are safe from every thread, also from one without a role stamp. An `approval` folder counts by its INDEX.md, so a product's own src/approval/ is none.
test('rule-guard: no role deletes, moves out or overwrites a picture of an approval/ folder with an INDEX.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'approval-')), CH = 'lib/characters/CH_x', home = process.env.CLAUDE_SETUP_HOME
  const put = (f) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x') }
  for (const f of [`${CH}/approval/INDEX.md`, `${CH}/approval/a.png`, `${CH}/approval/_superseded/old.png`, 'lib/hair/Approval/INDEX.md', 'src/approval/page.vue', 'tests/approval/a.png', 'new.png']) put(f)
  const a = (tool, input, { role = '', cwd = dir } = {}) => archivistFiles(tool, input, role, cwd)
  const A = `${CH}/approval/a.png`, W = A.replaceAll('/', '\\')
  try {
    process.env.CLAUDE_SETUP_HOME = dir
    const refused = {
      Bash: [`rm ${A}`, `rm -rf ${CH}/approval`, `rm ${CH}/approval/*.png`, `rm "${A}"`, `rm ${dir}/${A}`, `rm ~/${A}`, `rm $HOME/${A}`, `rmdir ${CH}/approval/`, `unlink ${A}`, `shred -u ${A}`, `truncate -s 0 ${A}`, `git rm ${A}`,
        `sudo git rm ${A}`, `git -C lib rm characters/CH_x/approval/a.png`, `mv ${A} /tmp/`, `mv -t /tmp ${A}`, `git mv ${A} ${CH}/approval/b.png`, `rename ${A} b.png`, `cd ${CH} && rm approval/a.png`, `cd ${CH}/approval && rm a.png`,
        `cd lib; cd characters/CH_x; mv approval/a.png .`, `rm ${CH}/approval/_superseded/../a.png`, `rm lib/hair/Approval/x.png`, `ls ${A}\nrm ${A}`],
      PowerShell: [`Remove-Item ${W}`, `ri ${W}`, `del ${W}`, `erase ${W}`, `rd /s /q lib\\characters\\CH_x\\approval`, `ren ${W} b.png`, `Rename-Item -NewName b.png -Path ${W}`, `rni ${W} b.png`, `mi ${W} C:\\x\\`, // path-lint: fixture
        `Move-Item -Destination out -Path ${W}`, `Set-Location lib\\characters\\CH_x; Remove-Item approval\\a.png`],
    }
    for (const [tool, commands] of Object.entries(refused)) for (const command of commands) for (const role of ['', 'Programmer', 'Archivist']) assert.match(a(tool, { command }, { role }) ?? '', /approval\/ holds the images/, `${role || 'no role'}: ${command}`)
    assert.match(a('Bash', { command: 'rm a.png' }, { cwd: join(dir, CH, 'approval') }) ?? '', /approval\/ holds/, 'the session already stands in the folder')
    for (const tool of ['Write', 'Edit']) for (const file_path of [join(dir, A), A]) assert.match(a(tool, { file_path }) ?? '', /approval\/ holds/, `${tool} ${file_path}`)

    const fine = [`cp new.png ${CH}/approval/`, `mv new.png ${CH}/approval/b.png`, `cp ${A} /tmp/`, `ls ${CH}/approval`, `mv ${A} ${CH}/approval/_superseded/`, `git mv ${A} ${CH}/approval/_superseded/a.png`, `cd ${CH}/approval && mv a.png _superseded/`,
      `rm ${CH}/approval/_superseded/old.png`, 'rm approval-notes.md', 'rm -r my_approval_old/', 'git rm src/approval/page.vue', 'rm tests/approval/a.png', `echo "rm ${A}"`, `git commit -m "rm ${A}"`, `rm ${A} # yskills asked`, `cd /tmp && rm ${A}`]
    for (const command of fine) assert.equal(a('Bash', { command }), null, command)
    for (const f of [`${CH}/approval/b.png`, `${CH}/approval/INDEX.md`, `${CH}/approval/_superseded/old.png`, 'src/approval/page.vue', 'tests/approval/a.png']) for (const tool of ['Write', 'Edit']) assert.equal(a(tool, { file_path: join(dir, f) }), null, `${tool} ${f}`)
    assert.match(a('Write', { file_path: join(dir, CH, 'approval', 'b.png') }, { role: 'Archivist' }) ?? '', /approval\/ holds/, 'an Archivist files no new picture either')
  } finally {
    if (home === undefined) delete process.env.CLAUDE_SETUP_HOME; else process.env.CLAUDE_SETUP_HOME = home
    rmSync(dir, { recursive: true, force: true })
  }
})

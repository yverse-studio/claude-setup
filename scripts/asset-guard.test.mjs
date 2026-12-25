// The archivist-files check (global/asset-guard.mjs), moved out of scripts/guards.test.mjs with its code (#1034). The other checks of that file have their own tests:
// scripts/pipeline-gates.test.mjs (pregate, owner rows), scripts/build-check.test.mjs, scripts/owner-correction.test.mjs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as asset from '../global/asset-guard.mjs'
import { seen } from './guard-seen.mjs'

const archivistFiles = seen('archivist-files', asset.archivistFiles, (role) => [role])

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

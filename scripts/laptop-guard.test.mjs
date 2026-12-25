// The laptop checks (global/laptop-guard.mjs): opens-window, blender-busy, blender-runner, long-timeout. Moved out of scripts/guards.test.mjs with their code (#1034).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as laptop from '../global/laptop-guard.mjs'
import { seen } from './guard-seen.mjs'
import { studioPath } from './paths.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { blenderStart } = laptop
const opensWindow = seen('opens-window', laptop.opensWindow)
const blenderServerBusy = seen('blender-busy', laptop.blenderServerBusy)
const blenderOutsideRunner = seen('blender-runner', laptop.blenderOutsideRunner, (env) => ['', env])
const longNeedsTimeout = seen('long-timeout', laptop.longNeedsTimeout, (env) => ['', env])

test('rule-guard: nothing opens on his screen unless he asked', async () => {
  const w = (command) => opensWindow('Bash', { command })
  const bl = '"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe"' // path-lint: fixture
  for (const c of ['explorer C:\\Users\\Claude\\Documents', 'ls ; explorer', 'Start-Process notepad.exe x.txt', 'cd x; start msedge https://a.b', 'xdg-open out.png', // path-lint: fixture
    `${bl} scene.blend`, `${bl} x.blend -- -b`, '& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" https://a.b', 'Invoke-Item sheet.png', // path-lint: fixture
    'cmd /c start "" a.png', 'powershell -Command "Invoke-Item a.png"', 'node scripts/laptop-job.mjs --name r -- blender x.blend -P a.py',
    'google-chrome https://a.b', 'chrome --headless-not https://a.b', '$p = Start-Process blender -ArgumentList x.blend -PassThru', 'Get-ChildItem *.png | ForEach-Object { Start-Process $_ }',
    'if (Test-Path a.png) { explorer a.png }', 'nohup blender x.blend &', 'timeout 60 blender x.blend', 'xargs -I{} explorer {}', 'bash -c "explorer ."', 'cmd /k start a.png', 'npx -y playwright test --headed',
    'npx playwright show-report', "# it's fine\nexplorer .", 'npx playwright test --headed', 'python -m webbrowser https://a.b', 'notepad a.txt']) assert.match(w(c) ?? '', /No windows/, c)
  for (const c of ['blender -b x.blend -P a.py', `${bl} --background --python a.py`, 'blender --command extension list', 'Start-Process -WindowStyle Hidden node a.mjs',
    'node scripts/laptop-job.mjs --name r -- blender -b x.blend -P a.py', 'chrome --headless --screenshot=a.png https://a.b', 'npx playwright test', 'grep -rn blender docs', 'npm start',
    'git log --oneline 2>&1 | tail -3', 'explorer C:\\x # yskills asked', 'pip install bpy', 'rg -n "start|explorer" docs', 'git commit -m "docs; explorer opens no window"',
    'grep -rn "Start-Process" docs scripts', 'git commit -m "fix: Start-Process now hidden"', 'git commit -m "guard: block \\"cmd /c start; explorer .\\" lines"', 'time grep -rn start docs', 'timeout 60 node a.mjs', 'echo Built $(date) start of run', 'echo $((1+2)) start', 'echo ${HOME} start',
    'node a.mjs --from $(git merge-base HEAD origin/main) start', "$body = @'\nDon't open anything\nStart the server\n'@\ngh pr create --body $body", 'cat <<"END-OF-BODY" > a.md\nStart the server\nExplorer shows it\nEND-OF-BODY', 'git commit -m "$(cat <<\'EOF\'\nfix: x\n\nBlender 5.2 is pinned\nStart the server\nExplorer shows it\nEOF\n)"',
    'cat > notes.md <<EOF\nChrome stays headless now\nEOF']) assert.equal(w(c), null, c)
  assert.equal(opensWindow('Write', { file_path: 'explorer.md' }), null)
})

// yskills 2026-11-03: the Blender workflow tips are enforced so no progress is lost (one Blender slot, bl_server.py).
test('rule guard: no second headless Blender while bl_server.py runs', async () => {
  const starts = ['blender -b x.blend', '"/c/Program Files/Blender Foundation/Blender 5.1/blender.exe" -b --python a.py', '& "C:\\Program Files\\Blender Foundation\\Blender 5.1\\blender.exe" --background f.blend', 'cd /x && blender.exe -b f.blend', '$BL -b f.blend', '%BL% -b --python j.py', 'Start-Process -FilePath "C:\\B\\blender.exe" -ArgumentList \'-b f.blend\'', 'nohup blender -b f.blend > log 2>&1 &'] // path-lint: fixture
  for (const c of starts) assert.ok(blenderStart(c), c)
  for (const c of ['python scripts/blender/pose_precheck.py', 'ls tools/blender/', 'grep -i blender log.txt', 'echo "blender-5.1"', 'git commit -m "fix: blender pose"']) assert.equal(blenderStart(c), null, c)
  const server = '"C:/Program Files/Blender Foundation/Blender 5.1/blender.exe" -b --factory-startup --python C:/x/qa/bl_server.py -- C:/x/bl_jobs' // path-lint: fixture
  const busy = (command, procs = `node.exe\n${server}`, tool = 'Bash') => blenderServerBusy(tool, { command }, procs)
  assert.match(busy('blender -b f.blend --python render.py') ?? '', /bl_server\.py läuft.*bl_jobs.*submit_strip\.sh.*NIGHT-CHAIN\.md.*Persistent Blender/s)
  assert.match(busy('& "C:\\B\\blender.exe" --background f.blend', undefined, 'PowerShell') ?? '', /bl_server/, 'PowerShell too')
  assert.equal(busy('blender -b f.blend', 'node.exe\nbash -c "grep bl_server.py x"'), null, 'no bl_server running')
  assert.equal(busy(server), null, 'the command that starts bl_server.py itself')
  assert.equal(busy('blender f.blend'), null, 'not headless')
  assert.equal(busy('blender --version'), null)
  assert.equal(blenderServerBusy('Write', { command: 'blender -b' }, server), null)
  let listed = 0
  blenderServerBusy('Bash', { command: 'git status' }, () => { listed++; return server })
  assert.equal(listed, 0, 'processes are listed only for a headless Blender start')

  const read = (file_path) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: file_path, name: 'Read', input: { file_path } }] } })
  process.env.STUDIO_ROOT ??= join(tmpdir(), 'studio-root-test') // the resolver has no default root
  const plan = read(studioPath('companyxy', 'ch01', 'NACHT-FIX-PLAN.md'))
  const animator = read(studioPath('repos', 'claude-setup', '.claude', 'skills', 'operator', 'roles', 'animator.md'))
  const dir = mkdtempSync(join(tmpdir(), 'blender-guard-'))
  rmSync(join(tmpdir(), 'claude-setup-guardlog-s1.jsonl'), { force: true }) // #729: the fixed session id keeps its guard log in tmpdir between runs
  try {
    const t = join(dir, 's1.jsonl')
    mkdirSync(join(dir, 's1', 'subagents'), { recursive: true })
    const run = (command, transcript, procs = '', agent_id) => {
      writeFileSync(t, transcript)
      return spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: 's1', transcript_path: t, agent_id, tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, CLAUDE_SETUP_PROCS: procs, CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
    }
    assert.equal(run('node scripts/laptop-job.mjs --no-progress t -- blender -b f.blend', `${plan}\n${animator}`).status, 0)
    assert.equal(run('blender -b f.blend', `${plan}\n${animator}`, server).status, 2, 'bl_server.py runs')
    assert.match(run('blender -b f.blend', `${plan}\n${animator}`).stderr, /laptop-job\.mjs/, 'plain headless start on the laptop: refused, the runner named (#607)')
    assert.equal(run('git status', '', server).status, 0)
    writeFileSync(join(dir, 's1', 'subagents', 'agent-a1.jsonl'), `${plan}\n${animator}`)
    assert.equal(run('node scripts/laptop-job.mjs --no-progress t -- blender -b f.blend', '', '', 'a1').status, 0, "a subagent's own reads count")
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// #607 (GameDev 2026-11-14): the slot lock and the RAM claim exist in scripts/laptop-job.mjs but nothing refused a headless start beside them. Plan: workflow-fable/2026-11-15-plan-607-blender-runner.md (T1 to T11).
test('rule guard: on the laptop a headless Blender start outside laptop-job.mjs is refused (#607)', async () => {
  const L = { STUDIO_ROOT: 'C:/Studio' } // path-lint: fixture
  const r = (command, env = L, tool = 'Bash') => blenderOutsideRunner(tool, { command }, env)
  assert.match(r('blender -b x.blend -a') ?? '', /laptop-job\.mjs" --name <job> .* -- blender -b x\.blend -a /)
  assert.match(r('blender -b x.blend -a') ?? '', /_claude\/_queue\/jobs/)
  assert.equal(r('node scripts/laptop-job.mjs --name r --progress-file p -- blender -b x.blend -a'), null, 'wrapped')
  assert.equal(r('blender --version'), null)
  assert.equal(r('blender -b x.blend -a', {}), null, 'cloud: no STUDIO_ROOT')
  assert.match(r('& "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background f.blend --python r.py', L, 'PowerShell') ?? '', /Blender 5\.2.blender\.exe/) // path-lint: fixture
  const mixed = r('node scripts/laptop-job.mjs --name a --no-progress x -- blender -b a.blend -f 1; blender -b b.blend -a') ?? ''
  assert.match(mixed, /b\.blend/)
  assert.doesNotMatch(mixed, /a\.blend/, 'only the unwrapped part is named')
  assert.equal(r('blender -b --factory-startup --python C:/x/qa/bl_server.py -- C:/x/bl_jobs'), null, 'the persistent server') // path-lint: fixture
  for (const c of ['blender x.blend', 'blender --command extension list', 'grep -rn "blender -b" docs', 'git commit -m "fix: blender -b render"', 'node scripts/render-queue.mjs C:/Studio/_claude/_queue']) assert.equal(r(c), null, c) // path-lint: fixture
  assert.equal(r('cat > run.sh <<EOF\nblender -b x.blend -a\nEOF'), null, 'a heredoc body is text')
  for (const c of ['$BL -b f.blend -P r.py', 'timeout 600 blender -b f.blend -a']) assert.ok(r(c), c)
  assert.equal(r('blender -b x.blend', L, 'Write'), null, 'not a shell tool')
})

test('rule guard: on Windows a long foreground command needs its own timeout (tool timeout kills the shell, not the child)', async () => {
  const W = { OS: 'Windows_NT' }
  const t = (command, timeout, env = W, tool = 'Bash') => longNeedsTimeout(tool, { command, timeout }, env, 'linux')
  assert.match(t('ffmpeg -i a.mp4 b.mp4', 600000) ?? '', /timeout <seconds>.*laptop-job\.mjs/s)
  assert.match(t('npm ci', 300000, W, 'PowerShell') ?? '', /Wait-Process/)
  for (const c of ['timeout 500 ffmpeg -i a.mp4 b.mp4', 'timeout -k 5 500 ffmpeg x', 'cd x && timeout 90 npm ci', 'timeout -s KILL 30 ffmpeg x', 'timeout -k 5 -s TERM 30 x', 'timeout --signal=KILL 30 x', 'cd /x && export A=1 && timeout 60 ffmpeg x', 'mkdir -p out && timeout 60 npm ci', 'node scripts/laptop-job.mjs --timeout-min 20 -- ffmpeg x']) assert.equal(t(c, 600000), null, c)
  assert.equal(t('Wait-Process -Id 4 -Timeout 300', 600000, W, 'PowerShell'), null, 'PowerShell -Timeout')
  assert.ok(t('Invoke-WebRequest u -TimeoutSec 5; ffmeg x', 600000, W, 'PowerShell'), '-TimeoutSec of another cmdlet is no wrapper')
  assert.match(t('timeout /t 500 && ffmpeg x', 600000) ?? '', /timeout/, 'the cmd.exe sleep is no timeout wrapper')
  for (const c of ['ffmpeg x # timeout 5', 'npm ci; echo "no timeout 5 here"', 'cat docs/laptop-job.mjs.md; ffmpeg x']) assert.ok(t(c, 600000), `refused: ${c}`)
  assert.ok(t('timeout 300 npm ci', 600000, W, 'PowerShell'), 'PowerShell: timeout is the cmd sleep')
  assert.equal(longNeedsTimeout('Bash', { command: 'npm run dev', timeout: 600000, run_in_background: true }, W, 'linux'), null, 'a background start is a service')
  assert.equal(t('ffmpeg x', 120000), null, 'the default 2 min is short')
  assert.equal(t('ffmpeg x', undefined), null, 'no tool timeout given')
  assert.equal(t('ffmpeg x', 600000, {}), null, 'cloud: not a Windows host')
  assert.equal(t('ffmpeg x', 600000, W, 'Write'), null)
})

test('rule guard: the timeout wrapper is read as a command, not as text', async () => {
  const W = { OS: 'Windows_NT' }
  const t = (command, tool = 'Bash') => longNeedsTimeout(tool, { command, timeout: 600000 }, W, 'linux')
  for (const c of ['/usr/bin/timeout 300 npm test', 'time timeout 300 npm test', 'if true; then timeout 60 npm ci; fi', 'A=1 timeout 60 npm ci', 'timeout 1.5h npm ci', 'node "C:/Studio/repos/claude-setup/scripts/laptop-job.mjs" --timeout-min 20 -- ffmpeg x', '(timeout 60 npm ci)']) assert.equal(t(c), null, c) // path-lint: fixture
  for (const c of ['npm ci', 'npm ci && echo "timeout 60 npm ci"', 'npm ci # timeout 60', 'node scripts/other.mjs laptop-job.mjs.bak', 'timeout /t 60', 'timeout -s 60 npm ci', "echo 'x' && npm ci"]) assert.ok(t(c), `refused: ${c}`)
})

test('rule guard: the pre hook refuses a long command without its own timeout, and heals on the third identical refusal (live process)', () => {
  const session = `long-live-${process.pid}-${Date.now()}`
  const run = (command, timeout) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), 'pre'], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command, timeout } }), env: { ...process.env, OS: 'Windows_NT', CLAUDE_SETUP_RULE_GUARD: '' }, encoding: 'utf8' })
  assert.equal(run('timeout 600 ffmpeg x', 600000).status, 0)
  assert.equal(run('ffmpeg x', 600000).status, 2)
  assert.match(run('ffmpeg x', 600000).stderr, /timeout <seconds>/)
  assert.equal(run('ffmpeg x', 600000).status, 0, 'a form check passes its third hit')
  assert.equal(run('ffmpeg x', 60000).status, 0)
})

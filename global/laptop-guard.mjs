#!/usr/bin/env node
// The laptop checks (#1034): opens-window, blender-busy, blender-runner, long-timeout. rule-guard.mjs loads this file for the calls that mayRefuse names.

import { execFileSync } from 'node:child_process'
import { WRAPPERS, bare, commandsOf, exeName, shellCommand, shellWords, winHost } from './rule-guard.mjs'

// Nothing opens on yskills' screen while Claude works, unless he asked (2026-11-11). Screenshots and renders run headless; `# yskills asked` lets a command through.
const WINDOW_APPS = /^(explorer|invoke-item|ii|xdg-open|notepad|mspaint|rundll32)$/
const BROWSERS = /^(chrome|google-chrome|chromium|chromium-browser|msedge|firefox|brave)$/
const flag = (args, re) => new RegExp(`(^|\\s)(${re})(\\s|$)`, 'i').test(args)
function opensOne(command, depth = 0) {
  const m = command.replace(/^(\w+=\S*\s+)+/, '').match(/^(?:"([^"]*)"|'([^']*)'|(\S+))\s*([\s\S]*)$/)
  if (!m || depth > 3) return false
  const exe = (m[1] ?? m[2] ?? m[3]).split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase()
  const args = m[4]
  const inner = (text) => commandsOf(text.trim().replace(/^(["'])([\s\S]*)\1$/, '$2')).some((c) => opensOne(c, depth + 1))
  // A wrapper's own flags and numbers come before the command it runs (`timeout 60`, `npx -y`, `xargs -I{}`).
  if (/^(npx|sudo|env|time|nohup|timeout|xargs|wsl)$/.test(exe)) return inner(args.replace(/^((-\S*|\d+\w?)\s+)+/, ''))
  if (exe === 'cmd' && /(^|\s)\/[ck]\s/i.test(args)) return inner(args.replace(/^[\s\S]*?\/[ck]\s+/i, ''))
  if (/^(powershell|pwsh|bash|sh|zsh)$/.test(exe) && /(^|\s)-(c|command)\s/i.test(args)) return inner(args.replace(/^[\s\S]*?-(c|command)\s+/i, ''))
  if (exe === 'node' && /laptop-job\.mjs\b[\s\S]*?\s--\s/.test(args)) return inner(args.replace(/^[\s\S]*?\s--\s+/, ''))
  if (/^(start-process|saps)$/.test(exe)) return !/-WindowStyle\s+Hidden|-NoNewWindow/i.test(args)
  if (exe === 'start') return !flag(args, '/b')
  if (WINDOW_APPS.test(exe)) return true
  if (BROWSERS.test(exe)) return !flag(args, '--headless(=\\S+)?|--version')
  if (exe === 'blender') return !flag(args.split(/\s--(\s|$)/)[0], '-b|--background|--version|-v|--help|-h|--command|-c')
  if (exe === 'playwright') return flag(args, '--headed|--ui|open|codegen|show-report|show-trace')
  if (/^(python\d?|py)$/.test(exe)) return /(^|\s)-m\s+webbrowser\b/.test(args)
  return false
}
export function opensWindow(tool, input = {}) {
  const cmd = tool === 'Bash' ? String(input.command ?? '') : ''
  if (!cmd || /#\s*yskills asked/i.test(cmd) || !commandsOf(cmd).some((c) => opensOne(c))) return null
  return "rule-guard: this opens a window on yskills' screen (docs/pc-claude-user.md, No windows): nothing pops up while Claude works unless he asked. Run it headless (Playwright or `--headless`, `blender -b`, `Start-Process -WindowStyle Hidden`), or, when he asked to see it, end the command with `# yskills asked`."
}

// A long foreground command (tool timeout above 2 min) carries its own `timeout N` or runs through laptop-job.mjs: on Windows the tool's timeout
// kills bash but leaves the child (find.exe, ffmpeg) running; GNU `timeout` kills it. One command of the line must be wrapped (a quoted "timeout 60"
// is text); a line of nothing but cd, export and the like is not long; a background start is a service.
const LONG_OK = /^(cd|pushd|popd|export|set|source|\.|echo|true|mkdir|unset|pwd)$/
const PRE_WRAP = /^(env|nice|time|sudo|nohup|stdbuf|ionice|command|exec|winpty)$/
const isGnuTimeout = (w) => { // its first plain word is a duration (`timeout /t 5` is the cmd.exe sleep)
  for (let k = 1; k < w.length; k++) { if (/^-[sk]$/.test(w[k])) k++; else if (!/^-/.test(w[k])) return /^\d*\.?\d+[smhd]?$/.test(w[k]) }
  return false
}
export function longNeedsTimeout(tool, input = {}, env = process.env, platform = process.platform) {
  if (!/^(Bash|PowerShell)$/.test(tool) || !winHost(env, platform) || input.run_in_background) return null
  if (!(Number(input.timeout) > 120000)) return null
  const command = String(input.command ?? ''), ps = tool === 'PowerShell'
  const peel = (w) => { // a command without assignments, keywords and the wrappers that sit before a timeout
    let c = bare(w)
    for (let hops = 0; hops < 4 && c.length && PRE_WRAP.test(exeName(c[0])); hops++) { let i = 1; while (i < c.length && (/^-/.test(c[i]) || /^\w+=/.test(c[i]) || (WRAPPERS[exeName(c[0])]?.test(c[i - 1]) && i > 1))) i++; c = bare(c.slice(i)) }
    return c
  }
  const flat = (cmds, bash, depth = 0) => cmds.flatMap((w) => { // `bash -c "<script>"` counts as the commands of its script, read as bash
    const c = peel(w), at = c.findIndex((a, k) => k > 0 && /^-[a-z]*c[a-z]*$/i.test(a))
    if (depth < 3 && c.length && /^(bash|sh|zsh|dash)$/.test(exeName(c[0])) && at > 0 && c[at + 1] !== undefined) return flat(shellWords(c[at + 1]), true, depth + 1)
    return [{ c, bash }]
  })
  const real = flat(shellWords(command, ps), !ps).filter(({ c }) => c.length && !/^[()]$/.test(c[0]) && !LONG_OK.test(exeName(c[0])))
  if (!real.length) return null
  const wrapped = real.some(({ c, bash }) => {
    const exe = exeName(c[0])
    return (bash && exe === 'timeout' && isGnuTimeout(c)) || (exe === 'node' && c.slice(1).some((a) => /(^|[\\/])laptop-job\.mjs$/.test(a)))
  })
  if (wrapped || (ps && /\bWait-(Process|Job)\b[^;|\n]*-Timeout\b/i.test(command))) return null
  return 'rule-guard: on Windows a long command (tool timeout above 2 min) needs its own timeout, because the tool\'s timeout kills the shell but leaves the child running, orphaned and hidden. Start it as `timeout <seconds> <command>` (GNU, Git Bash), or through `node scripts/laptop-job.mjs --timeout-min <N> -- <command>`, or in PowerShell with `-Timeout` on Wait-Process or Wait-Job (docs/pc-claude-user.md, Find hangs and timeouts).'
}

// Blender (yskills 2026-11-03: "no progress lost"): one Blender slot on the laptop. A headless start while the persistent
// bl_server.py runs is refused (cxy-repo tools/scenekit/NIGHT-CHAIN.md, Persistent Blender).
const BLENDER_EXE = String.raw`(?:"[^"\n]*[\\/]blender(?:\.exe)?"|'[^'\n]*[\\/]blender(?:\.exe)?'|(?:[^\s"';&|]*[\\/])?blender(?:\.exe)?|["']?(?:%BL\w*%|\$\{?(?:env:)?BL\w*\}?)["']?)`
const BLENDER_RUN = new RegExp(String.raw`(?:^|[;&|(\n\x60]|\s--\s|\b(?:then|do|else|exec|nohup|start|time|xargs|Start-Process(?:\s+-FilePath)?|timeout\s+\S+)\s)\s*(?:&\s*)?${BLENDER_EXE}(?=\s|$)`, 'i')
const HEADLESS = /(?:^|[\s'",])(?:-b|--background)(?=[\s'",]|$)/
const BL_SERVER_PROC = /blender(?:\.exe)?["']?\s.*bl_server\.py/i
export const blenderStart = (command) => BLENDER_RUN.exec(command)
// procs: the running processes' command lines, or a function that lists them (called only for a headless start).
export function blenderServerBusy(tool, input = {}, procs = '') {
  const command = shellCommand(tool, input)
  const start = blenderStart(command)
  if (!start || /bl_server\.py/i.test(command) || !HEADLESS.test(command.slice(start.index + start[0].length))) return null
  const running = String(typeof procs === 'function' ? procs() : procs).split('\n').some((l) => BL_SERVER_PROC.test(l))
  if (!running) return null
  return 'rule-guard: bl_server.py läuft schon und hält den einzigen Blender-Slot. Kein zweites `blender -b`: leg einen Job (*.py mit `result`-dict) in _archive/research/wild_life_notes/tools/bl_jobs oder nimm tools/submit_strip.sh <slot>. Siehe GitHub/cxy-repo/tools/scenekit/NIGHT-CHAIN.md, "Persistent Blender".'
}
// #607: a headless Blender start outside scripts/laptop-job.mjs is refused, so the slot lock and the RAM claim are used.
export function blenderOutsideRunner(tool, input = {}, env = process.env) {
  if (!env.STUDIO_ROOT) return null
  for (const c of commandsOf(shellCommand(tool, input))) {
    const start = blenderStart(c)
    if (!start || /bl_server\.py/i.test(c) || /laptop-job\.mjs\b/.test(c.slice(0, start.index + 4))) continue
    const args = c.slice(start.index + start[0].length)
    if (!HEADLESS.test(args)) continue
    const root = env.STUDIO_ROOT.replace(/\\/g, '/')
    return `rule-guard: on the laptop every headless Blender start goes through the job runner (docs/pc-claude-user.md, Blender limits). Wait for the slot: node "${root}/repos/claude-setup/scripts/laptop-job.mjs" --name <job> --progress-file <file> --plan <plan> --lock <LOCK.md> -- ${new RegExp(`${BLENDER_EXE}$`, 'i').exec(start[0])[0]}${args} (a still or a bake: --no-progress "<why>"; a check strip or test frame: --cheap "<why>" instead of --plan and --lock, operator/gate.md, Lock before an expensive step; no redirects). Or go on: write that command as "cmd" into ${root}/_claude/_queue/jobs/<NN>-<name>.json (format: scripts/render-queue.mjs).`
  }
  return null
}

export const listProcs = () => {
  if (process.env.CLAUDE_SETUP_PROCS !== undefined) return process.env.CLAUDE_SETUP_PROCS // tests
  try {
    return process.platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Process -Property CommandLine).CommandLine'], { encoding: 'utf8', timeout: 3500, windowsHide: true })
      : execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8', timeout: 3500 })
  } catch { return '' }
}

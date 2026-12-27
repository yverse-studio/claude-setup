// Who may record the director of rounds 4 to 6 when the session has no role stamp (#1079, gate round 1 of #1080). Run: node --test scripts/gate-director.test.mjs
// Builders run on Opus too and most cloud threads have no role stamp (#966). An unstamped Opus session records only a plan an Opus agent wrote, and never
// on a PR it worked on: the session ids in the commits and the PR body are compared with its own, and what cannot be compared is refused.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readLedger, writeLedger } from '../global/gate-rounds.mjs'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const ASSET = 'no_such_owner/vacation-game#13' // GitHub allows no _ in an owner, and gh is a stub here
const line = (id) => `Claude-Session: https://claude.ai/code/session_${id}`
const commit = (message, parents = 1) => ({ commit: { message }, parents: Array(parents).fill({}) })

test('an unstamped Opus session directs only with an agent plan and only a PR it did not work on', { skip: process.platform === 'win32' && 'the stub gh is a shell script' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-indep-')), bin = join(dir, 'bin')
  mkdirSync(bin)
  mkdirSync(join(dir, 'pf'))
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$2" in *commits*) cat "${dir}/commits.json";; *) cat "${dir}/pr.json";; esac\n`, { mode: 0o755 })
  const pr = (commits, body, count = commits.length) => {
    writeFileSync(join(dir, 'commits.json'), JSON.stringify(commits))
    writeFileSync(join(dir, 'pr.json'), JSON.stringify({ commits: count, body }))
  }
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_SETUP_GATE_DIR: join(dir, 'gate'), CLAUDE_SETUP_PROJECT_FILES: join(dir, 'pf'), CLAUDE_SETUP_RULE_GUARD: '', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01ME' }
  delete env.ANTHROPIC_MODEL
  const id = `gateindep${process.pid}`, log = join(tmpdir(), `claude-setup-calls-${id}`), stamp = join(tmpdir(), `claude-setup-role-${id}`)
  const hook = (mode, payload, e = env) => spawnSync(process.execPath, [join(root, 'global/rule-guard.mjs'), mode], { input: JSON.stringify({ cwd: dir, session_id: id, ...payload }), encoding: 'utf8', env: e })
  const plan = join(dir, 'plan.md'), planText = `Round 4 plan: fix the ground shadow centre.\n${'Goal, constraints, files and the done-test. '.repeat(8)}`
  const direct = (e = env, asset = ASSET, extra = {}) => hook('pre', { tool_name: 'Bash', tool_input: { command: `node ~/.claude/claude-setup/gate-rounds.mjs direct ${asset} --plan ${plan}` }, model: 'opus-test', ...extra }, e)
  const refused = (why, re, r = direct()) => { assert.equal(r.status, 2, why); assert.match(r.stderr, re, why) }
  try {
    writeLedger(join(dir, 'gate'), { ...readLedger(join(dir, 'gate'), ASSET), rounds: [1, 2, 3].map((n) => ({ n, score: null, pass: false, at: 'imported' })) })
    writeFileSync(plan, planText)
    pr([commit(line('01OTHER'))], line('01OTHER'))
    refused('another session built the PR, but the plan is its own', /no role stamp/)
    hook('calls', { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', model: 'opus', prompt: 'Read the three gate reports and plan round 4.' }, tool_response: { content: [{ type: 'text', text: planText }] } })
    assert.equal(direct().status, 0, 'an agent plan, on a PR another session built')
    pr([commit(line('01OTHER')), commit('Merge branch main', 2)], line('01OTHER'))
    assert.equal(direct().status, 0, 'a merge commit needs no line')

    pr([commit(line('01OTHER')), commit(line('01ME'))], line('01OTHER'))
    refused('one of its commits is on the PR', /worked on/)
    pr([commit(line('01OTHER'))], `Text\n${line('01ME')}`)
    refused('it opened the PR', /worked on/)
    pr([commit(line('01OTHER')), commit(line('01ME'), 2)], line('01OTHER'))
    refused('its merge commit is on the PR', /worked on/)

    pr([commit(line('01OTHER')), commit('fix: x')], line('01OTHER'))
    refused('a commit without the line', /cannot be compared/)
    pr([commit(line('01OTHER'))], 'no line')
    refused('a PR body without the line', /cannot be compared/)
    pr([commit(line('01OTHER'))], line('01OTHER'), 2)
    refused('not every commit was read', /cannot be compared/)
    pr([], line('01OTHER'))
    refused('no commits', /cannot be compared/)
    writeFileSync(join(dir, 'commits.json'), 'gone')
    refused('GitHub gives no answer', /cannot be compared/)
    pr([commit(line('01OTHER'))], line('01OTHER'))
    refused('a session with no id of its own', /cannot be compared/, direct({ ...env, CLAUDE_CODE_REMOTE_SESSION_ID: '' }))
    refused('a named asset has no commits', /cannot be compared/, direct(env, 'shell'))

    // Round 2 of #1080: a subagent's call names no session model, and the session's builder must not get through by letting one run the command.
    const bySub = (extra = { agent_id: 'sub1' }) => direct(env, ASSET, extra)
    assert.equal(bySub().status, 0, 'a subagent of a session that did not work on the PR')
    pr([commit(line('01ME'))], line('01ME'))
    refused('a subagent of the builder', /worked on/, bySub())
    refused('no model at all', /worked on/, bySub({ model: undefined }))
    pr([commit(line('01OTHER'))], `_https://claude.ai/code/session_01ME_`)
    refused('its id inside an italic link', /worked on/)
    writeFileSync(stamp, 'Programmer')
    refused('a subagent of a stamped builder', /this one is the Programmer/, bySub())
    refused('a stamped builder, agent plan or not', /this one is the Programmer/)
    // Round 3 of #1080: with no transcript, typed or relayed text stamps a Designer (#1069), so a builder could take the role and skip the comparison.
    const brief = 'Role: Designer · Kit: game · Size: S\nRound: 4\nAsset: x'
    for (const [how, prompt] of [['typed', brief], ['relayed', `<coordinator-relay>\n<relay from="coordinator" session="s">\n<note>\n${brief}\n</note>\n</relay>\n</coordinator-relay>`]]) {
      rmSync(stamp, { force: true })
      hook('prompt', { prompt })
      assert.equal(readFileSync(stamp, 'utf8'), 'Designer', `a ${how} brief writes the stamp`)
      pr([commit(line('01ME'))], line('01ME'))
      refused(`a ${how} Designer stamp on its own PR`, /worked on/)
      pr([commit(line('01OTHER'))], line('01OTHER'))
      assert.equal(direct().status, 0, 'and it may still direct another session\'s PR')
      writeFileSync(plan, `${planText}\nmine`)
      refused(`a ${how} Designer stamp with a plan of its own`, /no role stamp a transcript proves/)
      writeFileSync(plan, planText)
    }
    pr([commit(line('01ME'))], line('01ME'))
    writeFileSync(stamp, 'Reviewer')
    refused('a Reviewer stamp without a transcript is no better', /worked on/)
    const transcript = join(dir, 't.jsonl')
    writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { model: 'opus-test', content: [] } }))
    assert.equal(direct(env, ASSET, { transcript_path: transcript }).status, 0, 'a stamped Reviewer with a transcript needs no comparison')
  } finally { for (const f of [dir, log, stamp]) rmSync(f, { recursive: true, force: true }) }
})

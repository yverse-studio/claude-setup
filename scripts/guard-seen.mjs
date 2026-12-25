// For the tests of the checks in asset-guard.mjs and laptop-guard.mjs (#1034). The hook asks one of these checks only when mayRefuse says that it could refuse the call,
// so a sample that the check refuses and mayRefuse misses would pass in a session. seen() wraps a check: every sample it refuses in a test is held against mayRefuse too.
// `rest` picks { role, cwd, env, transcript } out of the check's own further arguments.
import assert from 'node:assert/strict'
import { mayRefuse } from '../global/rule-guard.mjs'

export const seen = (id, check, rest = () => ({})) => (tool, input, ...more) => {
  const why = check(tool, input, ...more)
  if (why) assert.ok(mayRefuse(id, tool, input, rest(...more)), `${id} refuses this call, but mayRefuse never hands it over: ${tool} ${JSON.stringify(input).slice(0, 300)}`)
  return why
}

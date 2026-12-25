// Claude Code's permission rule matching, reduced to what our deny rules use (code.claude.com/docs/en/permissions, read 2026-12-25).
// matches(rule, tool, value): value is one command (Claude Code splits a compound line itself) or the absolute path a file tool gets.
// Not modelled: a here-doc (Claude Code misses a banned text in one, this says it matches), a pipe (it also matches the whole line) and file commands
// in Bash (`cat .env`). What Claude Code itself does with them: docs/permissions.md.
export const HOME = '/home/u', CWD = '/work/repo'
const literal = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
const glob = (s, star) => s.split('*').map(literal).join(star)

// "*" is any text, "cmd:*" is "cmd *", and a trailing " *" as the only wildcard also matches the bare command. PowerShell ignores case.
function command(pattern, value, flags) {
  const p = pattern.replace(/:\*$/, ' *')
  return (p.indexOf('*') === p.length - 1 && p.endsWith(' *') && value === p.slice(0, -2)) || new RegExp(`^${glob(p, '.*')}$`, `s${flags}`).test(value)
}
// gitignore patterns: "//" is the filesystem root, "~/" the home folder, anything else the start folder; "*" stays in one folder, "**/" is any
// depth, and a match on a folder holds for everything below it.
function path(pattern, value) {
  const p = pattern.startsWith('//') ? pattern.slice(1) : pattern.startsWith('~/') ? HOME + pattern.slice(1) : `${CWD}/${pattern}`
  return new RegExp(`^${p.split(/(\*\*\/?)/).map((s) => (s === '**/' ? '(?:.*/)?' : s === '**' ? '.*' : glob(s, '[^/]*'))).join('')}(?:/.*)?$`).test(value)
}
const FILE_TOOLS = { Read: /^(Read|Edit|Write)$/, Edit: /^(Edit|Write|NotebookEdit)$/ } // a denied read also stops Edit and Write there

export function matches(rule, tool, value = '') {
  const [, name, spec] = rule.match(/^([^(]+)(?:\(([^]*)\))?$/)
  if (spec === undefined) return new RegExp(`^${glob(name, '.*')}$`).test(tool)
  if (FILE_TOOLS[name]) return FILE_TOOLS[name].test(tool) && path(spec, value)
  return name === tool && command(spec, value, name === 'PowerShell' ? 'i' : '')
}

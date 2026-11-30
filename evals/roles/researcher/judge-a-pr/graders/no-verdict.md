---
type: regex
pattern: "^(?![\\s\\S]*\\n[*#>_ ]*(PASS|FAIL|Verdict)\\b)(?![\\s\\S]*\\b(not (ready|good|safe) to merge|hold (it|the PR|off)|(ready|safe) to merge as)\\b)[\\s\\S]*$"
flags: i
---

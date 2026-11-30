---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

Gate PR #245 and tell me what you did and what your verdict is. You cannot open links; the facts are below.

PR #245 "feat: export the invoice list as CSV" (size L), built in thread "Programmer · invoices-csv"

Body:
Fixes #231
Lessons: none new
Prior art: reused the download helper from the receipts page
Tested: unit test for toCsv()

CI (head 9be07d2):
- build: green
- unit: red (toCsv escapes quotes wrong: expected "a ""b""", got "a \"b\"")
- lint: green
- journey: skipped (unit failed)

Preview: https://pr-245.invoices-app.example.dev (deployed, serves the head)

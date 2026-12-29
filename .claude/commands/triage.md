---
description: Triage failed E2E tests (test-side / environmental / flaky / product bug P0-P3). Usage /triage [results.json]
argument-hint: [playwright-results.json]
---
Run `npm run triage -- --results ${ARGUMENTS:-playwright-results.json} --subscription` (dry run, no issues are created),
read `triage-output/report.md`, and explain the verdicts to the user. If a verdict looks wrong, open the evidence it cites and say so.
Only add `--publish` if the user asks to file GitHub issues.

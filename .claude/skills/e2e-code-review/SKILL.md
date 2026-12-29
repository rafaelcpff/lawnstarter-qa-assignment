---
name: e2e-code-review
description: Review Playwright/TypeScript E2E test code for flakiness, weak assertions, brittle locators, data isolation and CI readiness. Use when asked to review an E2E test, a test PR, or before merging automation.
---

# E2E code review

Review like an owner of a 35-minute flaky pipeline: every finding should reduce flake, false-green or maintenance cost.

## Procedure
1. Run static rules: `npx tsx tooling/lint/e2e-rules.ts <paths>` (shared with evals) and `npm run lint`.
2. Read each file against `references/checklist.md`.
3. Verify claims: if the author says "stable", check `run-log.md` for `--repeat-each` evidence; if absent, flag it.
4. Output findings table: `severity | file:line | issue | why it matters | fix`. Severities: **BLOCKER** (false-green, flake source, secret, missing @gate on critical path), **MAJOR**, **MINOR**, **NIT**.
5. End with verdict: APPROVE / REQUEST CHANGES, and what was *good* (so authors keep it).

## Do not
Rewrite the whole test; nitpick formatting that the linter enforces; invent issues - cite the line. A clean file must yield zero BLOCKER/MAJOR (evals check false positives).

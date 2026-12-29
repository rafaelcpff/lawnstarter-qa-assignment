---
name: gherkin-test-cases
description: Generate Gherkin (.feature) test cases from a risk analysis and flow description. Use when asked to write test scenarios, acceptance criteria, BDD cases, or test cases for a flow before automating it.
---

# Gherkin test case generation

## Inputs
`docs/<flow>/risk-analysis.md` (run `risk-analysis` first if missing) and recon notes.

## Procedure
1. One `Feature` per flow with a short business-value description.
2. `Background` for shared preconditions only.
3. Happy path scenario first, tagged `@gate` only if the risk analysis says so. Add `@regression` for others, `@negative` for invalid input, plus a flow tag (`@signup`).
4. Use **declarative** steps (business intent: "When the customer schedules service every 2 months"), never UI mechanics (no click/css/xpath/selector words).
5. Variants -> `Scenario Outline` + `Examples` table; keep data explicit (no "valid data").
6. Every scenario ends with an observable outcome (Then ...) from the *final* system of record (e.g. the service appears in the customer's services list), not just "no error".
7. Trace: comment `# Risk: R1, R3` above each scenario.
8. Write `docs/<flow>/<flow>.feature`. Keep <= 1-3 `@gate` scenarios.

## Output contract (checked by evals)
- Parses: starts with `Feature:`, each Scenario has Given/When/Then.
- At least one `@gate` and at least one `@negative` or `@regression`.
- No implementation words: click, selector, css, xpath, locator, button id.
- Every scenario has a `# Risk:` trace comment.
- The happy-path scenario covers each flow step (contact info options, schedule, account+payment, onboarding skip, services confirmation).

## Anti-patterns
Imperative click-by-click steps; one giant scenario with multiple Thens unrelated; Examples with hidden magic values; asserting only on success toast.

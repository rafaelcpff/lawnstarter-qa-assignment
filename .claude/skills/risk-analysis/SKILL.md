---
name: risk-analysis
description: Risk analysis and blast-radius assessment for a user flow, feature or diff before writing tests. Use when asked to analyse risk, decide what to automate, what deserves a PR-gate (@gate) test, or what is impacted by a change.
---

# Risk analysis / blast radius

Turn a flow (URL, steps, ticket or diff) into a ranked risk table that drives *what* we test and *at which level*.
Output feeds the `gherkin-test-cases` skill.

## Inputs
- Flow name + entry URL / steps (required)
- Recon notes if present (`recon-output/<flow>/`), diff or ticket (optional)

## Procedure
1. **Decompose** the flow into numbered steps (S1..Sn). One row per user-visible state change.
2. **Map each step to components touched**: UI page, API/service, third party (payments, maps, email), data store, downstream consumers (e.g. pro dispatch, billing, notifications).
3. **Score** each step: `Likelihood (1-5) x Impact (1-5)`. Use `references/scoring.md`.
4. **Blast radius** per risk: who is hurt (customer / pro / business), how many, reversible?, detectable? (silent failures score higher).
5. **Decide test level and gate**: unit / contract / API / E2E / manual / skip (with reason). Apply the gate rule below.
6. **Variants & negative inputs**: list data variations worth covering (boundaries, empty, invalid, locale).
7. Write `docs/<flow>/risk-analysis.md` using `references/template.md`.

## Gate rule (`@gate`)
A scenario is `@gate` only if ALL hold: (a) revenue- or conversion-critical happy path, (b) failure would block most users, (c) deterministic and < ~3 min, (d) no unmocked dependency known to be flaky. Everything else is `@regression` (nightly / post-deploy). Maximum 1-3 gate tests per flow - the gate must stay fast. In the `Gate?` column write the gate scenario id (`G1`, `G2`) or `No`; several risks may share one id because one end-to-end scenario can cover them.

## Platform matrix
State the primary platform (here: mobile web first, desktop secondary) and which risks are layout-specific (pickers, payment widgets, master/detail). Gate tests run on all supported viewports; note any that are mobile-only.

## Output contract (checked by evals)
Sections in this order: `## Flow steps`, `## Risk register` (table, sorted by score desc, columns: ID, Step, Risk, L, I, Score, Blast radius, Level, Gate?), `## Gate decision`, `## Variants`, `## Out of scope / skipped on purpose`, `## Assumptions & open questions`.
Every step S1..Sn must appear in at least one risk row. Never invent endpoints or data - mark unknowns under Assumptions.

## Anti-patterns
- Scoring everything 5. Ranking must discriminate.
- Recommending E2E for logic that a unit/API test covers cheaper.
- Marking more than 3 tests `@gate`.

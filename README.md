# LawnStarter QA take-home - Task 1: AI tooling for an automated sign-up test

Playwright + TypeScript test for the **bush-trimming sign-up happy path**, plus reusable AI tooling (skills, slash commands, agents, evals) that another QA can run to automate the *next* flow.

```
Risk analysis -> Gherkin -> Recon -> Playwright automation (run + fix loop + 3x stability) -> E2E code review
   skill 1        skill 2                       skill 3                                          skill 4
```

## 1. Prerequisites
- Node.js >= 20 (tested on Node 26 via nvm) and npm
- Network access to `dev-signup-web.lawnstarter.com`, `dev-my.lawnstarter.com`, `js.stripe.com`
- Optional, for the AI tooling: [Claude Code](https://claude.com/claude-code) (any other AI assistant works too, see 4.3)

```bash
git clone https://github.com/rafaelcpff/lawnstarter-qa-assignment.git && cd lawnstarter-qa-assignment
npm ci
npx playwright install chromium
```

## 2. Run the test
```bash
npm run test:gate        # the PR-gate subset (@gate) - this is what CI runs
npm test                 # all tests
npm run test:headed      # watch it
npx playwright test --grep @gate --repeat-each=3   # stability check
npx playwright show-report                          # HTML report / traces
```
The test (`tests/e2e/signup/bush-trimming.spec.ts`, tags `@gate @signup`) follows the brief: prefilled link -> Full Yard, 3/0/0 shrubs -> Every 2 months + a new start date -> unique email + Stripe test card 4242 + terms -> skip extra services -> save property details -> asserts Bush Trimming (**Every 8 weeks**, 3 shrubs) is listed on `/services`. Each run creates a new customer in **dev** with a unique `qa+<timestamp>-<id>@example.com`.

Other checks: `npm run typecheck`, `npm run lint`, `npm run evals`.

## 3. CI (GitHub Actions)
- `.github/workflows/pr-gate.yml` - on every PR to `main` (and pushes to `main`): typecheck, lint, tooling evals, then `playwright test --grep @gate`. Report/traces are uploaded as an artifact. Mark the **"@gate E2E tests"** job as a required status check in branch protection to make it a real merge gate.
- `.github/workflows/evals.yml` - tooling evals when `.claude/**`, `tooling/**`, `docs/**` change, and weekly.

### 3.0 What the PR gate runs
| Job | Command | What |
|---|---|---|
| `@gate E2E tests` | `playwright test --grep @gate` | UI happy path on **mobile + desktop**, API smoke (`@api @gate`, 7 tests), fault-injection integration (`@integration @gate`, pricing 503 and booking 500 on both viewports). ~1.5 min |
| `API & integration tests` | `playwright test --project=api` | all 44 API tests: contract, negative 4xx, 3xx, auth boundary. ~15 s |
Both are typecheck/lint/evals-checked first (gate job). Make both checks required in branch protection.

### 3.0.1 API and integration tests
`tests/api` (project `api`, no browser) tests the sign-up GraphQL API and HTTP edges; `tests/e2e/signup/api-faults.spec.ts` injects 5xx/4xx at the browser to prove the funnel degrades safely. Designed from a captured network map: **[docs/api-map/signup-bush-trimming.md](docs/api-map/signup-bush-trimming.md)** (endpoints, risk-to-test matrix, findings). Re-capture the map with `npm run netmap`. Run locally: `npx playwright test --project=api`, `npx playwright test tests/e2e/signup/api-faults.spec.ts`. Known defects are encoded as `@known-defect` + `test.fail(...)`.

### 3.0.2 Test health: flakiness history, weekly eval drift, dashboard
| Workflow | When | What |
|---|---|---|
| `nightly.yml` | daily 03:00 UTC | full suite (all tests, both viewports + API) so every test gets samples |
| `record-results.yml` | after every PR gate / nightly run | appends per-test outcomes + durations to `results-history.json` on the long-lived `ci-data` branch |
| `flaky-report.yml` | daily 08:00 UTC | ranks tests by flakiness (flip rate / in-run retries), writes a summary, keeps one `Flaky test report` issue |
| `evals.yml` (schedule) | weekly, Mon 06:00 UTC | scored evals + live `@gate`x3 on the real app, compared with history: score drops, flipped checks, removed checks, lost skill coverage -> `Eval regression` issue |
A Claude artifact ("Test health dashboard", source in `tooling/dashboard/`) shows overview, daily results, trends, flakiest/slowest tests and eval health from a snapshot of the same JSON (`npm run dashboard:snapshot`; the artifact sandbox cannot fetch from GitHub, so refreshing means re-attaching the snapshot, see the doc). Everything is deterministic (no API key). Full description, metrics and thresholds: **[docs/test-health.md](docs/test-health.md)**. To seed history right away: Actions -> *Record test results* -> Run workflow -> `backfill: 20`.

### 3.1 Failure triage workflow (proposal - agent needs `ANTHROPIC_API_KEY`)
`.github/workflows/triage.yml` runs **automatically after a red PR gate** (not for green runs, not for fork PRs) or manually via *Run workflow* with a `run_id`. It downloads the failed run's `playwright-results.json` + artifacts and runs `npm run triage`: deterministic parsing/fingerprints, then a **read-only Claude agent** that compares each failure with the code base and decides `test-side | environmental | flaky | product-bug (P0-P3)`, then deterministic **guardrails**, then GitHub issues (de-duplicated) + a PR comment.

- **Needs a secret?** Only for the agent: add repo secret **`ANTHROPIC_API_KEY`** (Settings -> Secrets and variables -> Actions, or `gh secret set ANTHROPIC_API_KEY`). Without it the workflow still runs, deterministic-only, and never invents a P-level. ~$0.15-0.30 per run, capped by `--budget 2`.
- **Locally, with your own Claude account (no key):** `claude` (log in once), then `npm run triage:local` (dry run; creates nothing) or `npm run triage -- --subscription`.

Full details (trigger table, step by step, key setup, cost/safety, reading verdicts): **[docs/failure-triage.md](docs/failure-triage.md)**.

### 3.2 Viewports: mobile first, desktop second
`playwright.config.ts` defines two projects that run the same specs: **`mobile`** (Pixel 7, 412x915, touch; the primary experience, matching the demo video) and **`desktop`** (1280x900, secondary). The CI gate runs `@gate` on both (`--project=mobile` first in the report). Run one with `npx playwright test --project=mobile`. Page objects are layout-aware (e.g. date picker modal with OK on mobile vs popover on desktop; Stripe tabs vs accordion; service list vs list+details) and specs stay free of viewport conditionals.

## 4. The AI tooling
### 4.1 What is in the box
| Skill (`.claude/skills/*/SKILL.md`) | Command | Agent (`.claude/agents`) | Output |
|---|---|---|---|
| `risk-analysis` (risk + blast radius, decides what earns `@gate`) | `/risk-analysis <flow> <url>` | `risk-analyst` | `docs/<flow>/risk-analysis.md` |
| `gherkin-test-cases` | `/gherkin <flow>` | `test-designer` | `docs/<flow>/<flow>.feature` |
| `e2e-automation` (generate, **run**, fix, 3x stability, run-log) | `/automate-flow <flow> <url>` (whole chain) | `automation-engineer` | `tests/**`, `docs/<flow>/run-log.md` |
| `e2e-code-review` (flake, locators, assertions, data, tags) | `/review-e2e [path]` | `e2e-reviewer` (read-only) | findings table + verdict |
| evals for all of the above | `/run-evals [suite]` | - | pass/fail per case |

Supporting code: `tooling/recon.ts` (page recon: ARIA snapshot, fields, iframes, screenshot), `tooling/lint/e2e-rules.ts` (static rules shared by the reviewer and the evals), `tooling/evals/` (graders + fixtures).

### 4.2 Automate a new flow (Claude Code)
1. `cd` into the repo and start `claude` (skills/commands/agents in `.claude/` load automatically).
2. `/automate-flow <flow-name> <entry-url>`, e.g. `/automate-flow lawn-mowing-signup "https://dev-signup-web.lawnstarter.com/cart/contact-info/?...&intent=lawnMowing"`.
   It will: write the risk analysis -> write Gherkin -> run recon on each page (`npm run recon -- <url> <flow> <step>`) -> generate page objects + spec -> **run** the test, fix failures from traces, prove `--repeat-each=3` -> review its own code -> write `docs/<flow>/run-log.md`.
3. It stops and asks whenever a step, selector or datum is unknown. Answer, it continues.
4. Run `/run-evals` (or `npm run evals`) to validate artifacts; commit on a branch; open a PR - the `@gate` job runs.
Each step can also be run on its own (`/risk-analysis`, `/gherkin`, `/review-e2e`). Recon by hand: `npm run recon -- "<url>" <flow> 01-first-page` -> `recon-output/<flow>/01-first-page.md|png` (git-ignored).

### 4.3 Any other AI assistant
The skills are plain markdown. Paste/attach `.claude/skills/<skill>/SKILL.md` (+ its `references/`) as instructions, give it the flow URL/steps, and keep the same loop: artifacts -> `npm run evals` -> run test -> `npx tsx tooling/lint/e2e-rules.ts tests`.

### 4.4 Evaluation
See **[EVALS.md](EVALS.md)**: what was tested, what "good" means, where it failed, what changed. `npm run evals` runs everything offline in <5s; `EVALS_LIVE=1 npm run evals` also runs the gate test 3x against dev.

## 5. How AI was used (accepted / changed / rejected)
- Claude Code (Sonnet) planned the structure, wrote the skills, graders and first version of the page objects; I (a human) fixed the scope, the gate policy (max 1-3 gate tests, revenue path only) and the eval philosophy (deterministic graders).
- **Accepted**: page-object structure, recon script, seeded-bug review fixtures.
- **Changed after real runs**: 7 failing runs of generated code (see `docs/signup-bush-trimming/run-log.md`) led to the playbook in `e2e-automation/SKILL.md`; the first reviewer rule had false positives; the gate-count contract was wrong (EVALS.md #1-#7).
- **Rejected**: `force: true` for the `aria-disabled` terms checkbox (hides a real a11y defect) -> real mouse click + documented; `waitForTimeout`; typing into the date field (field ignores typing).

## 6. Findings worth telling the product team (UI + API; API ones detailed in docs/api-map)
1. Terms-of-service checkbox exposes `aria-disabled="true"` while being clickable - broken for assistive tech and automation.
2. React-select comboboxes (shrub counts) have no accessible name / label association.
3. Date-picker popover closes on page scroll and drops the first "Next month" click.
4. Two Stripe iframes share the title "Secure payment input frame".
5. **Mobile**: the Stripe card form is rendered in a narrow, fixed-height iframe that clips "Security code" below the fold; Pixel-sized screens show only part of the form.
6. **Mobile**: the Stripe "Card" accordion header ignores pointer clicks/taps in automation (keyboard Enter works); field labels differ per layout ("Expiration date" vs "Expiration (MM/YY)").
7. `/services` intermittently shows **"No services yet"** right after a successful booking (needed a reload; recorded as a test annotation, seen on mobile and desktop under load). Possible read-model lag: worth an API/DB check.
8. Mobile `/services` shows only a list card; details need a tap (not a bug, but the first assertion I wrote passed on hidden text - fixed).
9. **API**: `updateProspectState` persists any string; `acceptEstimates([])` -> "Internal server error"; re-pricing with 0 shrubs keeps stale estimates while `priceUnavailable: true`; REST 404 leaks `debug_messages.exception` (see docs/api-map).
10. Copy drift: brief says "Continue", UI says "Save & continue"; "Every 2 months" is displayed as "Every 8 weeks".

## 7. What I'd do next
Run the pipeline on a second, unseen flow and compare; add an LLM-as-judge rubric with a labelled golden set; test-data cleanup/seed API instead of accumulating dev customers; contract tests on the quote API; a post-deploy `@regression` nightly job; mobile viewport project once the popover issue is fixed.

## Repo map
`.claude/` skills, commands, agents - `.github/workflows/` CI - `tests/` specs, pages, fixtures - `tooling/` recon, lint rules, evals - `docs/<flow>/` artifacts produced by the tooling - `EVALS.md`.

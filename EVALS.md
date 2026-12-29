# How the AI tooling was evaluated

## What was tested
| Suite | Input | What "good" means (deterministic grader in `tooling/evals/run-evals.ts`) |
|---|---|---|
| `risk` | The real sign-up risk analysis + a deliberately bad one (unsorted, all scores max, 5 gates, missing sections) | All 6 required sections; rows sorted by score; score = L x I; scores discriminate; <= 3 distinct gate scenarios; every step S1..S7 covered |
| `gherkin` | The real feature + a bad one (click/css/xpath wording, no tags, no Given) | Parses; has `@gate` and a `@negative`/`@regression`; no implementation words; `# Risk:` trace per scenario; covers shrubs / frequency / card / skip / services |
| `automation` | The real spec + a bad spec | No forbidden constructs (sleep, networkidle, force, xpath, nth, `.only`, hard-coded email); tagged `@gate`; `test.step`; web-first assertions; asserts on the services outcome. **Live run**: `EVALS_LIVE=1 npm run evals` runs `@gate` x3 |
| `triage` | 8 error signatures, fingerprint stability, a **real** Playwright failure report, malformed/invented agent outputs, policy edge cases | Classifier verdicts as expected (incl. "outcome assertion != test-side"); fingerprints survive ids/timestamps/URLs; invalid agent JSON rejected; guardrails: `@gate` bug >= P1, low-confidence bug -> unknown, env signature beats shaky bug |
| `api` | The real API/integration suites + a trivial bad suite | Asserts 200/301/400/401/404/405; >= 3 `@gate` API tests; >= 10 negative tests; GraphQL `errors[]` contract; auth boundary; every `@known-defect` has `test.fail` with a reason; no tokens/secrets in code; 500 *and* 503 injected; >= 6 tests assert the funnel did not advance; a fault test is in the PR gate |
| `review` | Seeded-bug spec (9 defects) + clean spec | Reviewer rules must find **9/9** seeded defects and report **0** on the clean spec (false-positive check) |

Graders are intentionally LLM-free: repeatable, free, and runnable in CI (`evals.yml`, and as a step in `pr-gate.yml`). The LLM-driven part (the skills) is judged by the *artifacts* it produces. The ultimate end-to-end eval is: does the generated test pass 3/3 (`--repeat-each`) against the real dev site.

## Inputs meant to trip the tooling (and results)
| Trip-up | Where it hit | Result |
|---|---|---|
| Page shows a loading interstitial then redirects (cart id in URL) | recon + automation | Recon returned an empty page -> **changed recon to wait for an interactive element** |
| Controls with no accessible name (react-select) | automation | Scoped via question label; added to playbook |
| Checkbox exposed as `aria-disabled` | automation | Playwright refuses click; real mouse click after scroll; app a11y defect recorded; added to playbook |
| Duplicate Stripe iframes, duplicate hidden responsive text | automation | Strict-mode failures -> attribute disambiguation, `exact`, visible filter |
| Date picker popover closes on scroll / swallows clicks | automation | 2 flaky modes found only by `--repeat-each` -> retry-as-a-unit with outcome assertion; viewport pinned |
| Brief says "Continue", UI says "Save & continue"; "Every 2 months" shows "Every 8 weeks" | gherkin/automation | Documented in recon notes + feature; assert what users see |
| Bad fixtures (imperative Gherkin, gate overuse, seeded test smells) | all suites | All rejected / all 9 seeded defects found |

## Where it failed and what I changed
| # | Failure | Root cause | Change |
|---|---|---|---|
| 1 | `review/clean-no-false-positive` failed on first run | `weak-assertion` rule split tests on a regex that produced an empty segment (blank lines) and ignored `test.only(` | Rewrote splitter (multiline, `test.<modifier>(`); regression-protected by the two review cases |
| 2 | `recon` and eval runner crashed (`TransformError`) | Top-level `await` in a CommonJS package | `"type": "module"` + `allowImportingTsExtensions` |
| 3 | `recon` captured only the loading screen | Fixed 3s wait | Wait for visible interactive element (30s) |
| 4 | `risk/signup-happy` failed: "at most 3 gate rows" | One gate scenario legitimately covers several risks; grader counted rows | Contract changed: `Gate?` holds a gate scenario id (`G1`); grader counts distinct ids. SKILL.md + template updated |
| 5 | `risk/signup-happy` failed: sort order | My own risk table was mis-ordered (R3 10 before R4/R5 12) | Re-sorted; shows grader catches author error |
| 6 | Reviewer flagged a legitimate `.first()` ("first selectable day") | Rule has no escape hatch -> would train people to ignore it | Added justified-exception syntax `// e2e-allow:<rule> <reason>` (reason mandatory) |
| 7 | Generated spec failed 7 times in the run loop, then flaked 2/6 | See `docs/signup-bush-trimming/run-log.md` | Playbook in `e2e-automation/SKILL.md` updated with each lesson |

## Round 2: mobile-first viewport (new trip-ups for the automation skill)
Adding the Pixel 7 project to an already-green desktop test produced 7 new failure modes (table in `docs/signup-bush-trimming/run-log.md`, #11-#17): modal vs popover date picker, collapsed Stripe accordion that ignores pointer events, layout-dependent accessible names, clipped iframe, sticky bar covering the checkbox, assertion that passed on hidden text, intermittent empty `/services`. All were folded into the `e2e-automation` playbook. Lesson for the tooling: **desktop green is not evidence for mobile**, so the skill now requires 3/3 on every project, mobile first. Eval gap: the deterministic `automation` grader cannot see viewport coverage; next step is a check that `playwright.config.ts` defines a mobile project and that gate tests run on it.

## Round 3: API / integration tests
Designed from a captured network map (`npm run netmap`), then verified against the real dev API. Where my assumptions were wrong (each fixed in the tests, and a lesson for the tooling):
| Assumption | Reality | Change |
|---|---|---|
| Validation errors return 4xx | GraphQL returns **200 + `errors[]`**; only malformed JSON is 400 | Negative tests assert the error contract (`message`, `extensions.validation/guards`) |
| `createProspect` lists the requested service | Catalogue has cross-sell services; bush trimming appears after pricing | Assert the catalogue shape, bush trimming in the pricing tests |
| 0 shrubs leaks a price | Only when a valid price existed earlier on the same prospect (stale estimates) | Test re-prices the same prospect; kept as `@known-defect` |
| `GET /v1/orders/1` is auth-protected | 405 (method) - the app writes with `PUT`; `GET /v1/services` is public | Test the real write endpoint; `/v1/services` became a 2xx test |
| After a declined booking "Book Now" can be clicked again | Card form is cleared (SetupIntent consumed) | Recovery test re-enters the card |
Risk-based result: 4 product findings (docs/api-map section 4) and 7 faults proven safe (error shown, funnel stops, no order). Eval gap: the `api` grader checks structure and coverage, not whether assertions are *meaningful*; mutation testing (e.g. stub the API to return a wrong price and confirm a test fails) is the next step.

## Round 4: scored weekly evals and drift detection
Until now evals were pass/fail on each PR. A skill can degrade quietly (a check deleted, a grader loosened, the app's locators drifting) while everything stays green, so the weekly run is now *scored* and compared with history (details: docs/test-health.md).
| Metric | Why |
|---|---|
| aggregate + per-suite score (passed checks / checks) | finer than pass/fail: shows a slow slide |
| per-check pass/fail map | detects one check flipping pass -> fail |
| total checks, suites, skills covered | detects silent weakening (a check or suite removed, a skill without evals) |
| cases.json <-> runner consistency (`coverage` suite) | found real drift on first run: 5 of 9 declared case ids did not match the runner (`auto-live-run` vs `live-run-x3`, ...). Fixed with an explicit `runner` field per case |
| live `@gate`x3 on the real app (pass, flaky, duration) | static graders cannot see app/locator drift |
| triage agent verdict on the known real failure (needs key; else *skipped*) | model drift |
The detector (`drift.ts`) and the flakiness maths are themselves graded by the `drift` and `flaky` suites (12 + 18 checks, e.g. "always-fail is stable-fail, not flaky", "2 pp wobble tolerated", "removed check flagged").
Limits: the thresholds (5 pp, 2x duration, 4-run median) are starting points, to be tuned once a few weeks of history exist; the agent drift check is one sample (one fixture) and costs about $0.15 per run.

## Failure-triage agent: results
| Check | Result |
|---|---|
| Real failure: I mutated the spec to expect "Every 9 weeks" (app shows "Every 8 weeks") and ran triage with the agent on my own Claude login | Agent said `test-side`, 90% confidence: it compared the screenshot + ARIA snapshot with `recon-notes.md` and the feature, saw the page was correct and the expectation wrong. Cost $0.16 |
| Deterministic-only on the same failure | `unknown` (outcome assertion mismatch): correctly refuses to call it either |
| Found by evals/real data while building it | (a) first rule labelled a failed `expect(...)` "element(s) not found" as **test-side** - too eager: a missing outcome can be a product bug -> only *action* timeouts are test-side; (b) Playwright's JSON drops the `@` from tags, so the `@gate` guardrail would never have fired -> tags normalised |
| Not yet evaluated | A true positive `product-bug` with P-level from a real regression (none available in dev); needs seeded product-side faults (e.g. mock the quote API to return $0) and a labelled set to measure agent precision/recall and severity agreement |

## Known limits / next steps
- Graders check structure, not semantic quality (e.g. whether a risk score is *reasonable*). A next step is an LLM-as-judge rubric with a human-labelled golden set.
- Only one real flow automated; the pipeline has not yet been exercised on a flow it has never seen. Next: run `/automate-flow` on the "one-time lawn mowing" intent and record the delta.
- Dev data accumulates a customer per run; need a cleanup hook or a dedicated test tenant.

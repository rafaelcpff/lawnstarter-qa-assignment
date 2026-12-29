# Test health: flakiness history, weekly eval drift, dashboard
Three deterministic (LLM-free) workflows that give CI a memory. All data lives on the long-lived, machine-written branch **`ci-data`** (never merged into `main`; created automatically on first write).

```
PR gate / Nightly full suite ──(workflow_run)──> record-results ──> ci-data/results-history.json ─┬─> flaky-report (daily) ──> ci-data/flaky-report.{md,json} + issue "Flaky test report"
                                                                                                   └─> Claude artifact "Test health dashboard"
evals (weekly) ──> scored run ──> drift.ts vs ci-data/eval-history.json ──> issue "Eval regression" ───────────────────────────────────────────┘
```

## 1. Flakiness
| Piece | What it does |
|---|---|
| `nightly.yml` (daily 03:00 UTC) | Runs the **full** suite (all tests, mobile+desktop+api). The PR gate only runs `@gate`, so without it most tests would never get samples. |
| `record-results.yml` | After each finished "PR gate" / "Nightly full suite" run (pass **or** fail) downloads the tiny `results-*` artifacts and appends one run record. Idempotent (`runId+attempt+workflow`). Skips fork PRs. Can **backfill** (`workflow_dispatch`, input `backfill=N`). |
| `flaky-report.yml` (daily 08:00 UTC) | Builds the report, stores it on `ci-data`, writes the job summary, opens/updates **one** issue `Flaky test report` (label `flaky`) while any test is flaky, closes it when none is. |

**Record** (`results-history.json`): per run `{runId, attempt, sha, branch, event, workflow, startedAt, durationMs, totals, tests}`; per test `{s: p|f|x|s, d: ms, r: retries}`, id `project|file|title` (no line numbers, survives edits). `x` = failed then passed on retry (flaky *inside* the run). Pruned at 90 days / 500 runs.

**Metric** (window 14 days, scope `main` = non-PR runs on main, i.e. push + nightly; PR runs hold real failures of code under development so they are excluded; min 5 samples):
- `flipRate` = outcome changes between consecutive runs / (samples − 1)
- `retryFlakyRate` = runs with an in-run retry pass / samples
- `score` = max of the two. **flaky** ≥ 0.10, **watch** 0 < score < 0.10, **stable-pass** score 0, **stable-fail** = always failing (consistent but *broken*: listed separately, not "flaky"), **insufficient-data** < 5 samples (never reported "stable").

Always passing or always failing is consistent; an outcome that keeps changing is flaky, as intended.

Local: `npm run flaky:record -- playwright-results.json --run-id 1 --branch main --event schedule --workflow "Nightly full suite" --history h.json` then `npm run flaky:report -- --history h.json --days 30 --min-samples 3`.

## 2. Weekly eval drift
`evals.yml` on schedule (Mon 06:00 UTC) / dispatch runs `npm run evals -- --json eval-run.json` with `EVALS_LIVE=1` (the `@gate` tests ×3 on the real app) and, only if the `ANTHROPIC_API_KEY` secret exists, `EVALS_AGENT=1` (the triage agent must still call the committed real failure `test-side`; otherwise recorded as *skipped*, a warning).
Stored per run: aggregate + per-suite score (passed checks / checks; a rejected "bad fixture" counts as one check), every individual check result, skills covered, live pass/flaky/duration, agent verdict/cost.
`tooling/evals/drift.ts` compares with the previous run and the median of the last 4:

| Rule | Severity |
|---|---|
| any eval case failing now; a skill without a graded case; **cases.json ↔ runner mismatch** (the declarative files can no longer silently diverge from what runs) | regression |
| aggregate or suite score drop > 5 pp (vs previous, or vs median of last 4) | regression |
| a single check flipped pass → fail; total checks decreased (weakened evals); a suite disappeared | regression |
| live `@gate`×3 not 100% / any flaky (app or locator drift); agent verdict changed (model drift) | regression |
| live run > 2× median duration; agent check skipped; new suite without baseline | warning |

A regression fails the job and opens/updates one issue `Eval regression` (label `evals`); it closes itself when the next run is clean. The history is appended even on regression so it stays truthful. The detector itself is graded by the `drift` and `flaky` eval suites.

## 3. Dashboard (Claude artifact)
**"Test health dashboard"** (https://claude.ai/artifact/Bza7GnpcC1RnVwr7vDcd6e, private to the author; share from its page). Sections: overview (tests in the latest main run, passed / failed / flaky, 30-day pass rate, flaky-test count, run duration), daily results (stacked bars), trends (pass rate and duration per run), flakiest tests with outcome strips, slowest tests with change vs the previous 30 days, recent runs (links to GitHub), weekly eval health (score trend + latest suite scores).

**Data path.** Artifact pages run in a sandbox whose CSP blocks `fetch` to GitHub, so the page cannot read the `ci-data` branch live. Instead the data is *attached as files*:
```
git fetch origin ci-data && mkdir -p /tmp/ci && for f in results-history.json eval-history.json; do git show origin/ci-data:$f > /tmp/ci/$f; done
npm run dashboard:snapshot -- --data /tmp/ci --out /tmp/snap     # flat row files: summary, daily, runs, tests, evals, eval-suites
```
then re-upload the six JSON files to the artifact (ask Claude: "refresh the test health dashboard"; it uploads them and updates the dataset URLs). The page source is `tooling/dashboard/index.html`; the numbers on it are computed from the attached rows (every figure carries its dataset/field source mark). Because it is a snapshot, the footer shows when it was generated. A scheduled Claude routine can do the refresh daily if wanted; GitHub Actions cannot, because only Claude's artifact tools can upload.

## Operating notes
- First data appears after the first run following the merge; to seed it immediately run **Record test results → Run workflow → backfill = 20** (older runs whose artifacts expired are skipped).
- Writers use `tooling/ci-data.sh`: fresh clone → command → commit `[skip ci]` → push, retried up to 5× on a rejected push, so concurrent runs cannot lose a record (commands are idempotent).
- Permissions: `contents: write` only in jobs that push to `ci-data`; no secret is read by the recorders.
- Thresholds live in `tooling/flaky/report.ts` (`--threshold`, `--min-samples`, `--days`) and `THRESHOLDS` in `tooling/evals/drift.ts`.

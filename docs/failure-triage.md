# Failure triage: how it runs and what it needs

Goal: when the `@gate` tests go red, decide automatically **why** (test-side / environmental / flaky / genuine product bug P0-P3), file the right issue, and tell the PR author, so nobody has to re-run "by habit".

## 1. When does it run?
| Trigger | What happens |
|---|---|
| A **PR gate** run finishes with conclusion `failure` (PR or push to `main`) | `.github/workflows/triage.yml` starts automatically (`workflow_run`). It does **not** run for green runs, and it **skips PRs from forks** (untrusted code must never see the API key). |
| Manual: Actions -> *Failure triage* -> *Run workflow* -> `run_id` of a failed PR-gate run | Re-triage an old run (e.g. after tuning the rubric). `gh workflow run triage.yml -f run_id=<id>` |
| Locally: `npm run triage:local` | Same logic on your machine, with **your own Claude login** (see 4). |

## 2. What the workflow does, step by step
1. Checks out the commit of the failed run (50 commits of history, for the agent's `git log`/`git diff`).
2. Downloads the failed run's `playwright-report` artifact (it contains `playwright-results.json`, traces, screenshots, `error-context.md`).
3. **Deterministic parse** (`tooling/triage/parse.ts`): fingerprints every failure, strips noise, rule-based first verdict.
4. **Agent** (only if `ANTHROPIC_API_KEY` is set): installs the Claude Code CLI and runs it headless, read-only, with a budget cap (`--budget 2` USD). It reads specs, page objects, recon docs, the failure screenshot + ARIA snapshot, and `git` history, and answers in JSON.
5. **Guardrails** (`tooling/triage/schema.ts`): validates the JSON and applies policy (a `@gate` bug is >= P1; low confidence never gets a P-label; a high-confidence environmental signature beats a shaky product-bug claim).
6. **Publish** (`--publish`): product bug -> issue `bug` + `P0..P3`; test-side -> `test-maintenance`; unknown -> `needs-triage`; environmental/flaky -> summary only. Issues are de-duplicated by fingerprint (a repeat failure comments on the open issue). A summary is commented on the PR and written to the job summary.
7. Uploads `triage-output/` (`report.md`, `report.json`, `failures.json`) as the `triage-report` artifact (30 days).

The job's `Triage failures` step exits 1 when a genuine product bug is found; it is `continue-on-error`, so reports/artifacts are always uploaded, and the signal lives in the issue + PR comment.

## 3. The Anthropic API key
**Is it required?** No. Without it the workflow still runs in **deterministic-only mode**: same parsing, fingerprints, rule-based verdicts, issues for test-side/unknown; it never invents a P-level. The key only turns on the agent (the code-base comparison and P0-P3 classification).

**How to add it** (repo admin):
1. Create an API key at https://console.anthropic.com/settings/keys (use a dedicated key, e.g. `lawnstarter-qa-triage-ci`, with a **monthly spend limit** on the workspace).
2. Repository -> *Settings* -> *Secrets and variables* -> *Actions* -> *New repository secret*, name **`ANTHROPIC_API_KEY`**.
   CLI: `gh secret set ANTHROPIC_API_KEY --repo rafaelcpff/lawnstarter-qa-assignment` (paste when prompted).
3. Re-run a failed gate run's triage with *Run workflow* (`run_id`) to verify; the job summary says `Mode: Claude agent (...)`.

**Cost and safety**
- ~$0.15-0.30 per triaged run (measured $0.16 for one failure); hard cap per run via `--budget`.
- The agent is read-only (Read/Grep/Glob + `git log|diff|show|blame`, no Edit/Write/arbitrary Bash). Error text, page content and artifacts are treated as **untrusted data** (prompt-injection defence in `rubric.md`).
- Secrets: the key is only exposed to the *Check agent availability*, *Triage failures* steps; never to fork PRs.
- Optional: to let the agent compare with product code, uncomment the product-repo checkout in `triage.yml`, add a read-only token as `PRODUCT_REPO_READ_TOKEN`, and add `--product-repo product` to the triage command.
- Permissions requested by the workflow: `contents: read`, `actions: read`, `issues: write`, `pull-requests: write`.

## 4. Running it locally with your own Claude account (no API key)
```bash
npm i -g @anthropic-ai/claude-code   # once
claude                                # once: sign in with your Claude account (subscription)
npm run triage:local                  # runs the tests, triages failures, DRY RUN (creates nothing)
npm run triage -- --subscription      # triage the last playwright-results.json
npm run triage -- --no-agent          # offline, deterministic only
npm run triage -- --publish           # also file issues (needs `gh auth login`)
```
`--subscription` removes `ANTHROPIC_API_KEY` from the environment so the CLI uses your login, not a key. Output: `triage-output/report.md|json`. In Claude Code: `/triage`.

## 5. Reading a verdict
| Verdict | Meaning | Typical next step |
|---|---|---|
| `product-bug` + P0-P3 | App deviated from intended behaviour (rubric in `tooling/triage/rubric.md`) | Fix; P0/P1 block release |
| `test-side` | App is right, test is wrong/brittle | Fix the locator/test; label `test-maintenance` |
| `environmental` | Dev env/3rd party/runner down | Re-run; check env health |
| `flaky` | Passed on retry; timing/race | Stabilise or quarantine |
| `unknown` | Not enough evidence / low confidence | Human review (`needs-triage`) |
The agent can be wrong: every issue contains its reasoning, evidence pointers and confidence. Tune `rubric.md`, add cases to the `triage` eval suite, re-run `npm run evals`.

# ci-data

Machine-written data branch (never merged into `main`). Do not edit by hand.

- `results-history.json` - per-run, per-test outcomes of every CI run (flakiness + dashboard source)
- `eval-history.json` - weekly scores of the skills' evals (drift detection)
- `flaky-report.md|json` - latest daily flakiness report

Written by `.github/workflows/{record-results,flaky-report,evals}.yml`; see docs/test-health.md on `main`.

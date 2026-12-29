#!/usr/bin/env bash
# Runs a command against a fresh checkout of the long-lived `ci-data` branch and pushes what it changed.
# The branch is created (orphan) on first use. Safe under concurrency: on a rejected push the whole
# "fresh checkout -> command -> commit -> push" cycle is repeated (commands are idempotent).
#   usage: tooling/ci-data.sh "<commit message>" <command...>     (command sees $DATA_DIR)
set -euo pipefail
MSG="$1"; shift
REMOTE="${CI_DATA_REMOTE:-https://x-access-token:${GH_TOKEN:?GH_TOKEN required}@github.com/${GITHUB_REPOSITORY:?GITHUB_REPOSITORY required}.git}"
export DATA_DIR="${DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/../ci-data-checkout}"

for attempt in 1 2 3 4 5; do
  rm -rf "$DATA_DIR"
  if git ls-remote --exit-code --heads "$REMOTE" ci-data >/dev/null 2>&1; then
    git clone --quiet --depth 1 --branch ci-data "$REMOTE" "$DATA_DIR"
  else
    mkdir -p "$DATA_DIR"
    git -C "$DATA_DIR" init -q -b ci-data
    git -C "$DATA_DIR" remote add origin "$REMOTE"
    cat > "$DATA_DIR/README.md" <<'MD'
# ci-data

Machine-written data branch (never merged into `main`). Do not edit by hand.

- `results-history.json` - per-run, per-test outcomes of every CI run (flakiness + dashboard source)
- `eval-history.json` - weekly scores of the skills' evals (drift detection)
- `flaky-report.md|json` - latest daily flakiness report

Written by `.github/workflows/{record-results,flaky-report,evals}.yml`; see docs/test-health.md on `main`.
MD
  fi
  "$@"
  git -C "$DATA_DIR" config user.name "ci-data[bot]"
  git -C "$DATA_DIR" config user.email "ci-data@users.noreply.github.com"
  git -C "$DATA_DIR" add -A
  if git -C "$DATA_DIR" diff --cached --quiet; then echo "ci-data: nothing to commit"; exit 0; fi
  git -C "$DATA_DIR" commit -q -m "$MSG [skip ci]"
  if git -C "$DATA_DIR" push --quiet origin ci-data; then echo "ci-data: pushed ($MSG)"; exit 0; fi
  echo "ci-data: push rejected (attempt $attempt), retrying with a fresh checkout"
  sleep $((attempt * 3))
done
echo "ci-data: giving up after 5 attempts" >&2
exit 1

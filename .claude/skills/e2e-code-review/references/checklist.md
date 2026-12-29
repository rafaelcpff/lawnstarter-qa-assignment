# Checklist
Flakiness: hard sleeps; networkidle; force clicks; timing-dependent date/time; order dependence; retries masking; parallel collisions on shared data.
Locators: xpath, nth(), css chains, text that is copy-edited often; prefer role/label/test-id; iframes via frameLocator.
Assertions: asserts the outcome in the system of record (not just URL change); web-first (`expect(locator)`), no `expect(await ...)`; no `if` around assertions; no assertion-less tests.
Data: unique per run; no real PII; cleanup or idempotent; secrets from env.
Structure: page objects own locators; specs read like the feature; `test.step` per step; no logic in specs.
Tagging/CI: `@gate` on critical happy path only and total gate time budget; no `.only`/`.skip`; deterministic in CI headless.
Evidence: `--repeat-each` result, trace on failure, risk trace to feature.

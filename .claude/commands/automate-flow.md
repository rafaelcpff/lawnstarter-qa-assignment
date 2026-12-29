---
description: End-to-end pipeline - risk analysis, Gherkin, Playwright automation with run-and-validate loop, review. Usage /automate-flow <flow-name> <url>
argument-hint: <flow-name> <url>
---
Automate this flow: $ARGUMENTS
1. /risk-analysis  2. /gherkin  3. Recon (`npm run recon -- <url>` or Claude in Chrome), then `e2e-automation` skill via `automation-engineer` agent, including run loop and `--repeat-each=3`  4. /review-e2e on the new files.
Stop and ask the user whenever a step, selector or test datum is unknown. Finish with a summary: files created, run results, open questions.

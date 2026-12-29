---
description: Generate Gherkin test cases for a flow. Usage /gherkin <flow-name>
argument-hint: <flow-name>
---
Use the `gherkin-test-cases` skill (delegate to the `test-designer` agent) for flow: $ARGUMENTS
Requires `docs/<flow>/risk-analysis.md`; if missing, run /risk-analysis first. Then run `npm run evals -- gherkin`.

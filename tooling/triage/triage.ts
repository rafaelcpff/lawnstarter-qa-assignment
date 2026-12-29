/**
 * Failure triage: Playwright JSON results -> deterministic parse/classify -> (optional) Claude agent compares
 * failures with the code base -> deterministic guardrails -> report (+ GitHub issues).
 *
 *   npm run triage -- [--results playwright-results.json] [--no-agent] [--subscription]
 *                     [--product-repo ../product] [--model sonnet] [--base origin/main]
 *                     [--publish] [--pr 12] [--run-url URL] [--out triage-output]
 *                     [--artifacts dir-with-downloaded-test-results]
 *   npm run triage:local     # runs the tests first, then triages with YOUR Claude login
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseReport } from './parse.ts';
import { agentAvailable, runAgent } from './agent.ts';
import { applyGuardrails, deterministicTriage, validateAgentOutput } from './schema.ts';
import { publish, renderMarkdown } from './publish.ts';
import type { FinalTriage } from './types.ts';

const { values: a } = parseArgs({
  options: {
    results: { type: 'string', default: 'playwright-results.json' },
    out: { type: 'string', default: 'triage-output' },
    'no-agent': { type: 'boolean', default: false },
    subscription: { type: 'boolean', default: false },
    'product-repo': { type: 'string' },
    model: { type: 'string' },
    base: { type: 'string' },
    budget: { type: 'string' },
    publish: { type: 'boolean', default: false },
    pr: { type: 'string' },
    'run-url': { type: 'string' },
    artifacts: { type: 'string' },
  },
});

// --results accepts a comma-separated list (e.g. UI gate report + API report): failures are merged.
const resultFiles = a.results!.split(',').map((f) => f.trim()).filter((f) => existsSync(f));
if (!resultFiles.length) { console.error(`No results file at ${a.results}. Run the tests first (npx playwright test).`); process.exit(2); }
const parsed = resultFiles.map((f) => parseReport(JSON.parse(readFileSync(f, 'utf8'))));
const failures = parsed.flatMap((p) => p.failures);
const total = parsed.reduce((n, p) => n + p.total, 0);
const passed = parsed.reduce((n, p) => n + p.passed, 0);
// Artifacts downloaded from another CI run carry absolute paths of the original runner: remap them.
if (a.artifacts) {
  const dirs = a.artifacts.split(',').map((d) => d.trim());
  for (const f of failures) for (const att of f.attachments) {
    if (existsSync(att.path)) continue;
    const i = att.path.indexOf('test-results/');
    const hit = i >= 0 ? dirs.map((d) => join(d, att.path.slice(i))).find(existsSync) : undefined;
    if (hit) att.path = hit;
  }
}
console.log(`Parsed ${total} test(s): ${passed} passed, ${failures.length} failed/flaky.`);
mkdirSync(a.out!, { recursive: true });
writeFileSync(join(a.out!, 'failures.json'), JSON.stringify(failures, null, 2));
if (!failures.length) { console.log('Nothing to triage.'); process.exit(0); }

let results: FinalTriage[] = failures.map(deterministicTriage);
let meta = '_Mode: deterministic only (no agent)._';
if (!a['no-agent']) {
  const avail = agentAvailable({ subscription: a.subscription });
  if (!avail.ok) { console.warn(`Agent skipped: ${avail.reason}. Falling back to deterministic triage.`); meta = `_Mode: deterministic only - ${avail.reason}._`; }
  else {
    console.log(`Running triage agent (${avail.reason})...`);
    try {
      const res = runAgent(failures, { model: a.model, productRepo: a['product-repo'], subscription: a.subscription, baseRef: a.base, maxBudgetUsd: a.budget ? Number(a.budget) : undefined });
      const checked = validateAgentOutput(res.raw, failures);
      if (!checked.ok) throw new Error(`agent output rejected: ${checked.errors.join('; ')}`);
      const byFp = new Map(failures.map((f) => [f.fingerprint, f]));
      results = checked.triages.map((t) => applyGuardrails(t, byFp.get(t.fingerprint)!));
      meta = `_Mode: Claude agent${res.model ? ` (${res.model})` : ''}${res.costUsd ? `, cost $${res.costUsd.toFixed(2)}` : ''}; deterministic guardrails applied._`;
    } catch (e) {
      console.warn(`Agent failed: ${(e as Error).message}\nFalling back to deterministic triage.`);
      meta = `_Mode: deterministic only - agent failed: ${(e as Error).message.slice(0, 200)}_`;
    }
  }
}

const md = renderMarkdown(results, a['run-url'], meta);
writeFileSync(join(a.out!, 'report.json'), JSON.stringify(results, null, 2));
writeFileSync(join(a.out!, 'report.md'), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
console.log(`\n${md}\n`);
const log = publish(results, { dryRun: !a.publish, runUrl: a['run-url'], pr: a.pr });
log.forEach((l) => console.log(l));
if (!a.publish) console.log('\n(dry run: pass --publish to create GitHub issues)');
// Exit non-zero when a genuine bug was found, so the workflow can surface it.
process.exit(results.some((t) => t.verdict === 'product-bug') ? 1 : 0);

/**
 * Deterministic evals for the AI tooling (no LLM calls -> free, repeatable, CI-safe).
 * They grade the ARTIFACTS the skills produce (risk analysis, feature, spec) and
 * the reviewer's static rules against seeded-bug fixtures.
 * Usage: npm run evals [-- risk|gherkin|automation|review]
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { lintSpec } from '../lint/e2e-rules.ts';

type Check = { name: string; ok: boolean; detail?: string };
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

export function gradeRisk(md: string, steps = 7): Check[] {
  const sections = ['## Flow steps', '## Risk register', '## Gate decision', '## Variants', '## Out of scope / skipped on purpose', '## Assumptions & open questions'];
  const checks: Check[] = sections.map((s) => ({ name: `section "${s}"`, ok: md.includes(s) }));
  const reg = md.split('## Risk register')[1]?.split(/\n## /)[0] ?? '';
  const rows = reg.split('\n').filter((l) => /^\|\s*R\d+/.test(l)).map((l) => l.split('|').map((c) => c.trim()));
  const header = reg.split('\n').find((l) => /\|\s*ID\s*\|/.test(l))?.split('|').map((c) => c.trim()) ?? [];
  const sIdx = header.indexOf('Score'), gIdx = header.indexOf('Gate?'), stIdx = header.indexOf('Step');
  const scores = rows.map((r) => Number(r[sIdx]));
  checks.push({ name: 'risk rows present', ok: rows.length >= 3 });
  checks.push({ name: 'sorted by score desc', ok: scores.length > 0 && scores.every((s, i) => i === 0 || scores[i - 1] >= s) });
  checks.push({ name: 'scores discriminate (not all equal / not all max)', ok: new Set(scores).size > 1 && scores.some((s) => s < 15) });
  checks.push({ name: 'score = L x I', ok: rows.every((r) => Number(r[header.indexOf('L')]) * Number(r[header.indexOf('I')]) === Number(r[sIdx])) });
  // Several risks may share one gate scenario, so count distinct gate IDs (G1, G2...), not rows.
  // A bare "yes" is treated as its own gate (one per row) - the skill requires G<n> ids.
  const gates = new Set(rows.map((r) => (r[gIdx] ?? '').trim()).filter((g) => /^(G\d+|yes|y)/i.test(g)).map((g, i) => (/^G\d+/i.test(g) ? g.toUpperCase() : `row${i}`)));
  checks.push({ name: 'at most 3 distinct gate scenarios', ok: gates.size <= 3, detail: [...gates].join(',') });
  const covered = new Set(rows.flatMap((r) => (r[stIdx] ?? '').match(/S\d+/g) ?? []));
  checks.push({ name: `all ${steps} steps covered`, ok: Array.from({ length: steps }, (_, i) => `S${i + 1}`).every((s) => covered.has(s)), detail: [...covered].join(',') });
  return checks;
}

export function gradeGherkin(f: string, kw: string[] = []): Check[] {
  const lower = f.toLowerCase();
  const scenarios = f.split(/\n\s*(?=(?:@\S+\s*\n\s*)*Scenario)/).filter((b) => /Scenario/.test(b));
  return [
    { name: 'starts with Feature:', ok: /^\s*(@\S+\s*\n\s*)*Feature:/.test(f) },
    { name: 'has @gate', ok: /@gate/.test(f) },
    { name: 'has @negative or @regression', ok: /@negative|@regression/.test(f) },
    { name: 'every scenario has Given/When/Then', ok: scenarios.length > 0 && scenarios.every((s) => /\b(Given|Background)\b|Given/.test(f) && /\bWhen\b/.test(s) && /\bThen\b/.test(s)) },
    { name: 'no implementation words', ok: !/\b(click|css|xpath|selector|locator|button id)\b/i.test(f) },
    { name: 'every scenario has "# Risk:" trace', ok: scenarios.length > 0 && scenarios.every((s) => /#\s*Risk:/.test(s) || /#\s*Risk:/.test(f.slice(Math.max(0, f.indexOf(s) - 120), f.indexOf(s)))) },
    { name: 'at most 3 @gate scenarios', ok: (f.match(/@gate/g) ?? []).length <= 3 },
    ...kw.map((k) => ({ name: `covers "${k}"`, ok: lower.includes(k.toLowerCase()) })),
  ];
}

export function gradeAutomation(src: string): Check[] {
  const f = lintSpec(src).filter((x) => x.rule !== 'weak-assertion');
  return [
    { name: 'no forbidden constructs', ok: f.length === 0, detail: f.map((x) => `${x.rule}@${x.line}`).join(',') },
    { name: 'tagged @gate', ok: /@gate/.test(src) },
    { name: 'uses test.step', ok: /test\.step\(/.test(src) },
    { name: 'has web-first assertions', ok: /await expect\(/.test(src) },
    { name: 'asserts on services outcome', ok: /services/i.test(src) },
  ];
}

export function reviewFindings(src: string): string[] {
  return [...new Set(lintSpec(src).map((f) => f.rule))];
}

const results: Array<{ suite: string; id: string; pass: boolean; detail: string }> = [];
function record(suite: string, id: string, checks: Check[], expectFail = false) {
  const failed = checks.filter((c) => !c.ok);
  const pass = expectFail ? failed.length > 0 : failed.length === 0;
  results.push({ suite, id, pass, detail: expectFail ? `rejected as expected (${failed.length} checks failed)` : failed.map((c) => `${c.name}${c.detail ? ` [${c.detail}]` : ''}`).join('; ') });
}

const want = process.argv[2];
const run = (s: string) => !want || want === s;

if (run('risk')) {
  record('risk', 'signup-happy', gradeRisk(read('docs/signup-bush-trimming/risk-analysis.md')));
  record('risk', 'fixture-bad', gradeRisk(read('tooling/evals/fixtures/risk-bad.md')), true);
}
if (run('gherkin')) {
  record('gherkin', 'signup', gradeGherkin(read('docs/signup-bush-trimming/signup-bush-trimming.feature'), ['shrub', 'every 2 months', 'card', 'skip', 'services']));
  record('gherkin', 'fixture-bad', gradeGherkin(read('tooling/evals/fixtures/bad.feature')), true);
}
if (run('automation')) {
  record('automation', 'signup-spec', gradeAutomation(read('tests/e2e/signup/bush-trimming.spec.ts')));
  record('automation', 'fixture-bad', gradeAutomation(read('tooling/evals/fixtures/bad.spec.ts')), true);
  if (process.env.EVALS_LIVE) {
    const r = spawnSync('npx', ['playwright', 'test', '--grep', '@gate', '--repeat-each=3'], { stdio: 'inherit' });
    record('automation', 'live-run-x3', [{ name: 'playwright exit 0', ok: r.status === 0 }]);
  }
}
if (run('review')) {
  const seeded = ['hard-sleep', 'xpath', 'nth-locator', 'force-click', 'hardcoded-email', 'networkidle', 'no-gate-tag', 'only', 'weak-assertion'];
  const got = reviewFindings(read('tooling/evals/fixtures/bad.spec.ts'));
  record('review', 'seeded-bugs-all-found', seeded.map((s) => ({ name: `finds ${s}`, ok: got.includes(s) })));
  record('review', 'clean-no-false-positive', [{ name: 'zero findings', ok: reviewFindings(read('tooling/evals/fixtures/clean.spec.ts')).length === 0 }]);
}

for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.suite}/${r.id}${r.detail ? `  - ${r.detail}` : ''}`);
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);

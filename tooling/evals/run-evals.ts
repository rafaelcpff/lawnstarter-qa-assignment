/**
 * Deterministic evals for the AI tooling (no LLM calls -> free, repeatable, CI-safe).
 * They grade the ARTIFACTS the skills produce (risk analysis, feature, spec) and
 * the reviewer's static rules against seeded-bug fixtures.
 * Usage: npm run evals [-- risk|gherkin|automation|review]
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { lintSpec } from '../lint/e2e-rules.ts';
import { classify, fingerprint, parseReport } from '../triage/parse.ts';
import { applyGuardrails, validateAgentOutput } from '../triage/schema.ts';
import type { Failure, Triage } from '../triage/types.ts';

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

/** Deterministic triage layer: classifier signatures, fingerprint stability, agent-output validation, policy guardrails. */
export function gradeTriage(): Check[] {
  const checks: Check[] = [];
  const t = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
  const cases: Array<[string, string, string]> = [
    ['environmental', 'page.goto: net::ERR_NAME_NOT_RESOLVED at https://dev-signup-web.lawnstarter.com/', 'DNS error'],
    ['environmental', 'page.goto: Timeout 60000ms exceeded.', 'navigation timeout'],
    ['environmental', 'Error: 503 Service Unavailable', '503'],
    ['test-side', "Error: locator.fill: strict mode violation: locator('iframe') resolved to 2 elements", 'strict mode'],
    ['test-side', 'locator.click: Timeout 15000ms exceeded.\n  - <div> intercepts pointer events', 'overlay'],
    ['test-side', 'TypeError: Cannot read properties of undefined', 'test code error'],
    ['unknown', 'Error: expect(locator).toBeVisible() failed\nLocator: getByText(/Active:/)\nError: element(s) not found', 'outcome assertion -> candidate product bug, NOT test-side'],
    ['unknown', 'something totally unfamiliar', 'no signature'],
  ];
  for (const [want, err, label] of cases) t(`classify: ${label} -> ${want}`, classify(err, 'failed').verdict === want, classify(err, 'failed').verdict);
  t('classify: retry-pass -> flaky', classify('anything', 'flaky').verdict === 'flaky');
  t('classify: env wins over assertion when both match', classify('expect(locator).toBeVisible() failed\npage.goto: net::ERR_CONNECTION_REFUSED', 'failed').verdict === 'environmental');
  t('fingerprint stable across ids/timestamps/urls',
    fingerprint('a', 'Error at https://x.com/cart/ABCDEF123456XYZ/p 2026-12-29T10:00:01Z 123 items') === fingerprint('a', 'Error at https://x.com/cart/ZZZZZZ999999AAA/p 2027-01-02T11:11:11Z 456 items'));
  t('fingerprint differs per test', fingerprint('a', 'boom') !== fingerprint('b', 'boom'));

  const real = parseReport(JSON.parse(read('tooling/triage/fixtures/real-outcome-mismatch.json')));
  t('parse: real Playwright report -> 1 failure with tags', real.failures.length === 1 && real.failures[0].tags.includes('@gate'), String(real.failures.length));
  t('parse: real outcome mismatch is not auto-blamed on the test', real.failures[0]?.preliminary.verdict === 'unknown');

  const f = (over: Partial<Failure> = {}): Failure => ({ fingerprint: 'fp1', title: 'T', file: 'f', line: 1, tags: ['@gate'], status: 'failed', retries: 0, error: 'e', attachments: [], preliminary: { verdict: 'unknown', confidence: 'low', signals: [] }, ...over });
  const tri = (over: Partial<Triage> = {}): Triage => ({ fingerprint: 'fp1', verdict: 'product-bug', confidence: 0.9, severity: 'P3', reasoning: 'r', evidence: ['x'], suggestedAction: 'a', ...over });
  t('validate: accepts well-formed output', validateAgentOutput({ triages: [tri()] }, [f()]).ok);
  t('validate: rejects product-bug without severity', !validateAgentOutput({ triages: [tri({ severity: null })] }, [f()]).ok);
  t('validate: rejects severity on non-bug', !validateAgentOutput({ triages: [tri({ verdict: 'test-side', severity: 'P2' })] }, [f()]).ok);
  t('validate: rejects invented fingerprint', !validateAgentOutput({ triages: [tri({ fingerprint: 'nope' })] }, [f()]).ok);
  t('validate: rejects missing failure', !validateAgentOutput({ triages: [] }, [f()]).ok);
  t('validate: rejects garbage', !validateAgentOutput('lol', [f()]).ok);
  t('guardrail: @gate product-bug P3 raised to P1', applyGuardrails(tri({ severity: 'P3' }), f()).severity === 'P1');
  t('guardrail: @gate P0 stays P0', applyGuardrails(tri({ severity: 'P0' }), f()).severity === 'P0');
  t('guardrail: non-gate P3 stays P3', applyGuardrails(tri({ severity: 'P3' }), f({ tags: ['@regression'] })).severity === 'P3');
  const low = applyGuardrails(tri({ confidence: 0.4, severity: 'P1' }), f());
  t('guardrail: low-confidence product-bug -> unknown, no P-label', low.verdict === 'unknown' && low.severity === null);
  const env = applyGuardrails(tri({ confidence: 0.7 }), f({ preliminary: { verdict: 'environmental', confidence: 'high', signals: ['network error'] } }));
  t('guardrail: env signature beats shaky product-bug', env.verdict === 'environmental' && env.severity === null);
  const sure = applyGuardrails(tri({ confidence: 0.95 }), f({ preliminary: { verdict: 'environmental', confidence: 'high', signals: ['network error'] } }));
  t('guardrail: confident product-bug survives env signature', sure.verdict === 'product-bug');
  return checks;
}

/** API/integration suite: structural quality bar (status-code coverage, gate subset, negative paths, documented known defects). */
export function gradeApiSuite(files: Record<string, string>, faults: string): Check[] {
  const api = Object.values(files).join('\n');
  const statuses = [200, 301, 400, 401, 404, 405];
  return [
    ...statuses.map((c) => ({ name: `asserts HTTP ${c}`, ok: new RegExp(`toBe\\(${c}\\)|toEqual\\(\\[?${c}`).test(api) || (c === 401 && /\[401, 403\]/.test(api)) })),
    { name: 'has a fast @gate API subset', ok: (api.match(/'@api', '@gate'/g) ?? []).length >= 3 },
    { name: 'has negative-path tests (>= 10)', ok: (api.match(/@negative/g) ?? []).length >= 10 },
    { name: 'covers GraphQL error contract (errors[])', ok: /body\.errors/.test(api) },
    { name: 'covers auth boundary (Unauthenticated / Prospect not found)', ok: /Unauthenticated/.test(api) && /Prospect not found/.test(api) },
    { name: 'known defects use test.fail with a reason', ok: (api.match(/test\.fail\(true, '[^']{15,}'\)/g) ?? []).length === (api.match(/@known-defect/g) ?? []).length && /@known-defect/.test(api) },
    { name: 'no hard-coded secrets/tokens', ok: !/eyJ[A-Za-z0-9_-]{20,}|sk_live|AKIA[0-9A-Z]{12}/.test(api + faults) },
    { name: '5xx covered via fault injection (500 and 503)', ok: /httpFault\(500/.test(faults) && /httpFault\(503/.test(faults) },
    { name: 'fault tests assert funnel does not advance', ok: (faults.match(/toHaveURL\(\//g) ?? []).length >= 6 },
    { name: 'a fault test is in the PR gate', ok: /@integration', '@gate'/.test(faults) },
  ];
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
if (run('triage')) record('triage', 'deterministic-layer', gradeTriage());
if (run('api')) {
  record('api', 'suite-quality', gradeApiSuite(
    { graphql: read('tests/api/signup-graphql.spec.ts'), http: read('tests/api/http-edge.spec.ts') },
    read('tests/e2e/signup/api-faults.spec.ts')));
  record('api', 'fixture-bad', gradeApiSuite({ x: "test('x', async () => { expect(1).toBe(1) })" }, ''), true);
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

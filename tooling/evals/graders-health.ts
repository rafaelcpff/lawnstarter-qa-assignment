/** Self-tests of the test-health tooling (flakiness maths + drift detector), expressed as eval checks. No I/O, no network. */
import { extractTests, mergeTests, totalsOf, type PwReport } from '../flaky/record.ts';
import { buildReport } from '../flaky/report.ts';
import { appendRun, prune } from '../flaky/store.ts';
import type { History, Outcome, RunRecord } from '../flaky/types.ts';
import { detect, type EvalRun } from './drift.ts';

type Check = { name: string; ok: boolean; detail?: string };

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n, 3)).toISOString();
function run(n: number, tests: Record<string, Outcome>, over: Partial<RunRecord> = {}): RunRecord {
  const t = Object.fromEntries(Object.entries(tests).map(([k, s]) => [k, { s, d: 1000, r: s === 'x' ? 1 : 0 }]));
  return { runId: n, attempt: 1, runNumber: n, sha: 'abc', branch: 'main', event: 'schedule', workflow: 'Nightly full suite', startedAt: day(n), durationMs: 1, totals: totalsOf(t), tests: t, ...over };
}

export function gradeFlaky(): Check[] {
  const checks: Check[] = [];
  const h: History = { version: 1, runs: [] };
  const seq: Outcome[] = ['p', 'f', 'p', 'f', 'p', 'f', 'p', 'f', 'p', 'f'];
  for (let i = 0; i < 10; i++) {
    appendRun(h, run(i, {
      'mobile|a.spec.ts|always passes': 'p',
      'mobile|a.spec.ts|always fails': 'f',
      'mobile|a.spec.ts|alternates': seq[i],
      'mobile|a.spec.ts|retry flaky': i % 3 === 0 ? 'x' : 'p',
      'mobile|a.spec.ts|skipped': 's',
      ...(i >= 7 ? { 'mobile|a.spec.ts|new test': 'p' as Outcome } : {}),
    }));
  }
  appendRun(h, run(99, { 'mobile|a.spec.ts|always passes': 'f' }, { event: 'pull_request', branch: 'feature/x', startedAt: day(5) }));
  const r = buildReport(h, { days: 60, scope: 'main', minSamples: 5, threshold: 0.1, now: new Date(day(12)) });
  const by = Object.fromEntries(r.tests.map((t) => [t.id.split('|')[2], t]));
  checks.push({ name: 'always-pass test is stable-pass (score 0)', ok: by['always passes']?.classification === 'stable-pass' && by['always passes'].score === 0 });
  checks.push({ name: 'always-fail test is stable-fail, NOT flaky', ok: by['always fails']?.classification === 'stable-fail' });
  checks.push({ name: 'alternating test is flaky with flip rate 1', ok: by['alternates']?.classification === 'flaky' && by['alternates'].flipRate === 1 });
  checks.push({ name: 'in-run retry test is flaky (4 of 10 runs)', ok: by['retry flaky']?.classification === 'flaky' && by['retry flaky'].retryFlakyRate === 0.4 });
  checks.push({ name: 'fewer than min samples => insufficient-data (never "stable")', ok: by['new test']?.classification === 'insufficient-data' });
  checks.push({ name: 'skipped tests are not sampled', ok: !by['skipped'] });
  checks.push({ name: 'PR runs are excluded from the main scope', ok: by['always passes']?.failed === 0 });
  checks.push({ name: 'PR scope sees only PR runs', ok: buildReport(h, { days: 60, scope: 'pr', minSamples: 1, threshold: 0.1, now: new Date(day(12)) }).runsConsidered === 1 });
  checks.push({ name: 'ranking: flakiest first, stable-fail before stable-pass', ok: r.tests[0].classification === 'flaky' && r.tests[0].score >= r.tests[1].score && r.tests.findIndex((t) => t.classification === 'stable-fail') < r.tests.findIndex((t) => t.classification === 'stable-pass') });
  checks.push({ name: 'window: runs older than the window are ignored', ok: buildReport(h, { days: 5, scope: 'main', minSamples: 1, threshold: 0.1, now: new Date(day(12)) }).runsConsidered === 3 });

  checks.push({ name: 'append is idempotent (same runId+attempt+workflow)', ok: !appendRun(h, run(3, {})) && h.runs.length === 11 });
  checks.push({ name: 'a re-run attempt is a new record', ok: appendRun(h, run(3, { x: 'p' }, { attempt: 2 })) });
  const old: History = { version: 1, runs: [run(0, { a: 'p' }, { startedAt: '2020-01-01T00:00:00Z' }), run(1, { a: 'p' })] };
  checks.push({ name: 'prune drops runs older than 90 days', ok: prune(old, new Date(day(10))) === 1 && old.runs.length === 1 });

  const pw: PwReport = { suites: [{ suites: [{ specs: [
    { title: 'ok', file: 'a.spec.ts', tests: [{ projectName: 'mobile', status: 'expected', results: [{ status: 'passed', duration: 10 }] }] },
    { title: 'retried', file: 'a.spec.ts', tests: [{ projectName: 'mobile', status: 'flaky', results: [{ status: 'failed', duration: 5 }, { status: 'passed', duration: 7 }] }] },
    { title: 'broken', file: 'a.spec.ts', tests: [{ projectName: 'desktop', status: 'unexpected', results: [{ status: 'failed', duration: 9 }] }] },
    { title: 'skipme', file: 'a.spec.ts', tests: [{ projectName: 'api', status: 'skipped', results: [] }] },
    { title: 'ok', file: 'a.spec.ts', tests: [{ projectName: 'mobile', status: 'expected', results: [{ status: 'passed', duration: 1 }] }] },
  ] }] }] };
  const t = extractTests(pw);
  checks.push({ name: 'parser maps expected/flaky/unexpected/skipped to p/x/f/s', ok: t['mobile|a.spec.ts|ok'].s === 'p' && t['mobile|a.spec.ts|retried'].s === 'x' && t['desktop|a.spec.ts|broken'].s === 'f' && t['api|a.spec.ts|skipme'].s === 's' });
  checks.push({ name: 'parser records retries and last-attempt duration', ok: t['mobile|a.spec.ts|retried'].r === 1 && t['mobile|a.spec.ts|retried'].d === 7 });
  checks.push({ name: 'parser disambiguates duplicate titles', ok: Boolean(t['mobile|a.spec.ts|ok #2']) });
  const m = { k: { s: 'p' as Outcome, d: 1, r: 0 } };
  mergeTests(m, { k: { s: 'f', d: 1, r: 0 } });
  checks.push({ name: 'merging two reports keeps the worse outcome', ok: m.k.s === 'f' });
  checks.push({ name: 'totals are computed from outcomes', ok: JSON.stringify(totalsOf(t)) === JSON.stringify({ passed: 2, failed: 1, flaky: 1, skipped: 1 }) });
  return checks;
}

const baseRun = (over: Partial<EvalRun> = {}): EvalRun => ({
  at: '2026-01-05T06:00:00Z', sha: 'a', event: 'schedule', durationMs: 1000,
  aggregate: { score: 1, checks: 100, passedChecks: 100, cases: 10, passedCases: 10 },
  suites: { risk: { score: 1, checks: 20, passed: 20, cases: 2, ms: 5 }, gherkin: { score: 1, checks: 20, passed: 20, cases: 2, ms: 5 } },
  checks: { 'risk/x|has sections': true, 'gherkin/y|has gate': true },
  skills: { total: 4, covered: 4, uncovered: [] }, ...over,
});

export function gradeDrift(): Check[] {
  const prev = [baseRun(), baseRun(), baseRun()];
  const rules = (cur: EvalRun) => detect(prev, cur).filter((f) => f.severity === 'regression').map((f) => f.rule);
  return [
    { name: 'identical run => no regression', ok: rules(baseRun()).length === 0 },
    { name: 'first ever run (no history) => no regression', ok: detect([], baseRun()).filter((f) => f.severity === 'regression').length === 0 },
    { name: 'aggregate score drop > 5pp is flagged', ok: rules(baseRun({ aggregate: { score: 0.9, checks: 100, passedChecks: 90, cases: 10, passedCases: 10 } })).includes('score-drop') },
    { name: 'a 2pp wobble is tolerated', ok: !rules(baseRun({ aggregate: { score: 0.98, checks: 100, passedChecks: 98, cases: 10, passedCases: 10 } })).includes('score-drop') },
    { name: 'suite score drop is flagged', ok: rules(baseRun({ suites: { ...baseRun().suites, risk: { score: 0.8, checks: 20, passed: 16, cases: 2, ms: 5 } } })).includes('suite-score-drop') },
    { name: 'pass -> fail flip of a single check is flagged', ok: rules(baseRun({ checks: { 'risk/x|has sections': false, 'gherkin/y|has gate': true } })).includes('check-flipped') },
    { name: 'fewer total checks (weakened evals) is flagged', ok: rules(baseRun({ aggregate: { score: 1, checks: 90, passedChecks: 90, cases: 10, passedCases: 10 } })).includes('checks-removed') },
    { name: 'a removed suite is flagged', ok: rules(baseRun({ suites: { risk: baseRun().suites.risk } })).includes('suite-removed') },
    { name: 'lost skill coverage is flagged', ok: rules(baseRun({ skills: { total: 4, covered: 3, uncovered: ['risk-analysis'] } })).includes('skill-coverage') },
    { name: 'a flaky live run is flagged (app drift)', ok: rules(baseRun({ live: { total: 6, passed: 6, flaky: 1, durationMs: 1 } })).includes('live-stability') },
    { name: 'wrong agent verdict is flagged (model drift)', ok: rules(baseRun({ agent: { verdict: 'product-bug', confidence: 0.9, correct: false } })).includes('agent-drift') },
    { name: 'skipped agent check is only a warning', ok: detect(prev, baseRun({ agent: { skipped: true } })).every((f) => f.severity === 'warning') },
  ];
}

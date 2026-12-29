/**
 * Flattens the ci-data JSON files into the small row-per-record files the "Test health dashboard" artifact attaches.
 * (The artifact sandbox cannot fetch from GitHub, so the data is attached as files; refresh = re-run this + re-upload.)
 *   tsx tooling/dashboard/snapshot.ts --data <dir with results-history.json[, eval-history.json]> --out <dir> [--repo owner/name]
 * Output: summary.json (1 row), daily.json, runs.json, tests.json, evals.json, eval-suites.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { EvalHistory } from '../evals/drift.ts';
import { buildReport } from '../flaky/report.ts';
import { loadHistory } from '../flaky/store.ts';
import type { RunRecord } from '../flaky/types.ts';

const { values } = parseArgs({ options: { data: { type: 'string' }, out: { type: 'string' }, repo: { type: 'string', default: 'rafaelcpff/lawnstarter-qa-assignment' }, days: { type: 'string', default: '30' } } });
if (!values.data || !values.out) { console.error('usage: snapshot.ts --data <dir> --out <dir>'); process.exit(2); }
const days = Number(values.days);
const hist = loadHistory(join(values.data, 'results-history.json'));
const evalPath = join(values.data, 'eval-history.json');
const evals: EvalHistory = existsSync(evalPath) ? JSON.parse(readFileSync(evalPath, 'utf8')) : { version: 1, runs: [] };

const isMain = (r: RunRecord) => r.branch === 'main' && r.event !== 'pull_request';
const total = (r: RunRecord) => r.totals.passed + r.totals.failed + r.totals.flaky;
const rate = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const runs = [...hist.runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
const now = new Date();

const runRows = runs.map((r) => ({
  runId: r.runId, runNumber: r.runNumber, startedAt: r.startedAt, date: r.startedAt.slice(0, 10), workflow: r.workflow, branch: r.branch, event: r.event,
  scope: isMain(r) ? 'main' : 'pr', passed: r.totals.passed, failed: r.totals.failed, flaky: r.totals.flaky, skipped: r.totals.skipped, executed: total(r),
  passRate: rate(r.totals.passed + r.totals.flaky, total(r)), durationSec: Math.round(r.durationMs / 1000), url: `https://github.com/${values.repo}/actions/runs/${r.runId}`,
}));

const byDay = new Map<string, { date: string; passed: number; flaky: number; failed: number; runs: number }>();
for (const r of runRows.filter((x) => x.scope === 'main')) {
  const d = byDay.get(r.date) ?? { date: r.date, passed: 0, flaky: 0, failed: 0, runs: 0 };
  d.passed += r.passed; d.flaky += r.flaky; d.failed += r.failed; d.runs++;
  byDay.set(r.date, d);
}
const daily = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ ...d, passRate: rate(d.passed + d.flaky, d.passed + d.flaky + d.failed) }));

const prevNow = new Date(now.getTime() - days * 864e5);
const cur = buildReport(hist, { days, scope: 'main', minSamples: 5, threshold: 0.1, now });
const prev = buildReport({ version: 1, runs: hist.runs.filter((r) => r.startedAt < prevNow.toISOString()) }, { days, scope: 'main', minSamples: 1, threshold: 0.1, now: prevNow });
const prevMean = new Map(prev.tests.map((t) => [t.id, t.meanMs]));
const tests = cur.tests.map((t) => {
  const [project, file, ...title] = t.id.split('|');
  const before = prevMean.get(t.id);
  return {
    id: t.id, project, file, title: title.join('|'), samples: t.samples, failed: t.failed, flakyInRun: t.flakyInRun, score: t.score, classification: t.classification,
    meanMs: t.meanMs, p95Ms: t.p95Ms, prevMeanMs: before ?? null, changePct: before ? Math.round(((t.meanMs - before) / before) * 100) : null, outcomes: t.lastOutcomes.join(''),
  };
});

const mainRuns = runRows.filter((r) => r.scope === 'main');
const latest = mainRuns[mainRuns.length - 1];
const win = mainRuns.filter((r) => r.startedAt >= prevNow.toISOString());
const exec = win.reduce((n, r) => n + r.executed, 0);
const slowest = [...tests].sort((a, b) => b.meanMs - a.meanMs)[0];
const summary = [{
  generatedAt: now.toISOString(), windowDays: days, runsInWindow: win.length, totalRuns: runRows.length, prRuns: runRows.length - mainRuns.length,
  latestWorkflow: latest?.workflow ?? null, latestRunNumber: latest?.runNumber ?? null, latestAt: latest?.startedAt ?? null, latestUrl: latest?.url ?? null,
  latestPassed: latest?.passed ?? 0, latestFailed: latest?.failed ?? 0, latestFlaky: latest?.flaky ?? 0, latestSkipped: latest?.skipped ?? 0, latestExecuted: latest?.executed ?? 0, latestDurationSec: latest?.durationSec ?? 0,
  windowPassRate: rate(win.reduce((n, r) => n + r.passed + r.flaky, 0), exec), windowExecuted: exec,
  testsTracked: tests.length, flakyTests: cur.counts.flaky, watchTests: cur.counts.watch, brokenTests: cur.counts['stable-fail'], insufficientTests: cur.counts['insufficient-data'],
  slowestTest: slowest?.title ?? null, slowestMeanMs: slowest?.meanMs ?? 0,
}];

const evalRows = evals.runs.map((e) => ({ at: e.at, date: e.at.slice(0, 10), event: e.event, score: Math.round(e.aggregate.score * 1000) / 10, checks: e.aggregate.checks, cases: e.aggregate.cases, skillsCovered: e.skills.covered, skillsTotal: e.skills.total, liveTotal: e.live?.total ?? null, livePassed: e.live?.passed ?? null, liveFlaky: e.live?.flaky ?? null, liveSec: e.live ? Math.round(e.live.durationMs / 1000) : null }));
const evalSuites = evals.runs.flatMap((e) => Object.entries(e.suites).map(([suite, s]) => ({ at: e.at, date: e.at.slice(0, 10), suite, score: Math.round(s.score * 1000) / 10, checks: s.checks })));

mkdirSync(values.out, { recursive: true });
const files: Record<string, unknown> = { 'summary.json': summary, 'daily.json': daily, 'runs.json': runRows, 'tests.json': tests, 'evals.json': evalRows, 'eval-suites.json': evalSuites };
for (const [n, v] of Object.entries(files)) writeFileSync(join(values.out, n), `${JSON.stringify(v)}\n`);
console.log(`snapshot: ${runRows.length} runs, ${daily.length} days, ${tests.length} tests, ${evalRows.length} eval runs -> ${values.out}`);

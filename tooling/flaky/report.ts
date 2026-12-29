/**
 * Flakiness report from the run history. Deterministic.
 *   flipRate       = outcome changes between consecutive runs / (samples - 1)
 *   retryFlakyRate = runs where the test failed then passed on retry / samples
 *   score          = max(flipRate, retryFlakyRate)
 * A test that always passes OR always fails is consistent (the latter is "broken", reported separately, not "flaky").
 * Usage: tsx tooling/flaky/report.ts --history results-history.json [--days 14] [--scope main|pr|all] [--min-samples 5] [--threshold 0.1] [--out dir]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadHistory } from './store.ts';
import type { Classification, FlakyReport, History, Outcome, RunRecord, Scope, TestStats } from './types.ts';

export interface ReportOptions { days: number; scope: Scope; minSamples: number; threshold: number; now?: Date }

export function inScope(r: RunRecord, scope: Scope): boolean {
  if (scope === 'all') return true;
  const isPr = r.event === 'pull_request';
  return scope === 'pr' ? isPr : r.branch === 'main' && !isPr;
}

const percentile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
};

export function classify(samples: number, failed: number, passed: number, score: number, o: Pick<ReportOptions, 'minSamples' | 'threshold'>): Classification {
  if (samples < o.minSamples) return 'insufficient-data';
  if (passed === 0 && failed === samples) return 'stable-fail';
  if (score >= o.threshold) return 'flaky';
  return score > 0 ? 'watch' : 'stable-pass';
}

export function buildReport(h: History, o: ReportOptions): FlakyReport {
  const now = o.now ?? new Date();
  const cutoff = new Date(now.getTime() - o.days * 864e5).toISOString();
  const runs = h.runs.filter((r) => r.startedAt >= cutoff && inScope(r, o.scope)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const seq = new Map<string, { s: Outcome; d: number }[]>();
  for (const r of runs) for (const [id, t] of Object.entries(r.tests)) {
    if (t.s === 's') continue;
    if (!seq.has(id)) seq.set(id, []);
    seq.get(id)!.push({ s: t.s, d: t.d });
  }
  const tests: TestStats[] = [];
  for (const [id, xs] of seq) {
    const failed = xs.filter((x) => x.s === 'f').length;
    const x = xs.filter((v) => v.s === 'x').length;
    const passed = xs.length - failed;
    const bin = xs.map((v) => v.s === 'f');
    let flips = 0;
    for (let i = 1; i < bin.length; i++) if (bin[i] !== bin[i - 1]) flips++;
    const flipRate = xs.length > 1 ? flips / (xs.length - 1) : 0;
    const retryFlakyRate = x / xs.length;
    const score = Math.max(flipRate, retryFlakyRate);
    const ds = xs.map((v) => v.d);
    tests.push({
      id, samples: xs.length, passed, failed, flakyInRun: x, flips,
      flipRate: round(flipRate), retryFlakyRate: round(retryFlakyRate), score: round(score),
      classification: classify(xs.length, failed, passed, score, o),
      meanMs: Math.round(ds.reduce((a, b) => a + b, 0) / ds.length), p95Ms: percentile(ds, 0.95),
      lastOutcomes: xs.slice(-20).map((v) => v.s),
    });
  }
  const rank: Record<Classification, number> = { flaky: 0, watch: 1, 'stable-fail': 2, 'insufficient-data': 3, 'stable-pass': 4 };
  tests.sort((a, b) => rank[a.classification] - rank[b.classification] || b.score - a.score || a.id.localeCompare(b.id));
  const counts = { 'stable-pass': 0, 'stable-fail': 0, flaky: 0, watch: 0, 'insufficient-data': 0 } as Record<Classification, number>;
  for (const t of tests) counts[t.classification]++;
  return { generatedAt: now.toISOString(), windowDays: o.days, scope: o.scope, minSamples: o.minSamples, threshold: o.threshold, runsConsidered: runs.length, counts, tests };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const strip = (o: Outcome[]) => o.map((x) => ({ p: '🟩', f: '🟥', x: '🟨', s: '⬜' })[x]).join('');
const short = (id: string) => { const [p, f, ...t] = id.split('|'); return `${t.join('|')} <sub>${p} · ${f.replace(/^.*\//, '')}</sub>`; };

export function renderMarkdown(r: FlakyReport): string {
  const l: string[] = [];
  l.push(`# Flaky test report`, '',
    `Window: last ${r.windowDays} days · scope: \`${r.scope}\` · ${r.runsConsidered} runs · min ${r.minSamples} samples · flaky if score ≥ ${r.threshold} · generated ${r.generatedAt}`, '',
    `| flaky | watch | stable-fail | stable-pass | insufficient data |`, `|---|---|---|---|---|`,
    `| **${r.counts.flaky}** | ${r.counts.watch} | **${r.counts['stable-fail']}** | ${r.counts['stable-pass']} | ${r.counts['insufficient-data']} |`, '');
  const flaky = r.tests.filter((t) => t.classification === 'flaky' || t.classification === 'watch').slice(0, 10);
  l.push(`## Flakiest tests (top 10)`, '');
  if (!flaky.length) l.push(r.runsConsidered ? '_None: every test with enough samples is consistent._' : '_No runs in this window yet._');
  else l.push(`| # | test | score | flip rate | in-run retry rate | samples | last outcomes (old → new) |`, `|---|---|---|---|---|---|---|`,
    ...flaky.map((t, i) => `| ${i + 1} | ${short(t.id)} | **${t.score}** | ${t.flipRate} | ${t.retryFlakyRate} | ${t.samples} | ${strip(t.lastOutcomes)} |`));
  const broken = r.tests.filter((t) => t.classification === 'stable-fail');
  l.push('', `## Consistently failing (broken, not flaky)`, '');
  l.push(broken.length ? broken.map((t) => `- ${short(t.id)} - failed ${t.failed}/${t.samples} runs`).join('\n') : '_None._');
  l.push('', `_Score = max(flip rate, in-run retry rate). 🟩 passed 🟥 failed 🟨 passed on retry._`);
  return l.join('\n');
}

export function main(argv: string[]): number {
  const { values } = parseArgs({ args: argv, options: {
    history: { type: 'string', default: join(process.env.DATA_DIR ?? '.', 'results-history.json') }, days: { type: 'string', default: '14' }, scope: { type: 'string', default: 'main' },
    'min-samples': { type: 'string', default: '5' }, threshold: { type: 'string', default: '0.1' }, out: { type: 'string', default: process.env.DATA_DIR },
  } });
  const report = buildReport(loadHistory(values.history!), { days: Number(values.days), scope: values.scope as Scope, minSamples: Number(values['min-samples']), threshold: Number(values.threshold) });
  const md = renderMarkdown(report);
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'flaky-report.md'), `${md}\n`);
    writeFileSync(join(values.out, 'flaky-report.json'), `${JSON.stringify(report)}\n`);
  }
  console.log(md);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));

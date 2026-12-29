/**
 * Drift / regression detector for the weekly eval run. Deterministic.
 * Compares the current scored run with the stored history (previous run + median of the last 4).
 *   tsx tooling/evals/drift.ts --current eval-run.json [--history eval-history.json] [--md out.md] [--result out.json] [--append]
 * Exit code: 1 when a REGRESSION is found (without --append); with --append the run is always stored (history stays truthful)
 * and the verdict is written to --result for the workflow to act on.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export interface SuiteScore { score: number; checks: number; passed: number; cases: number; ms: number }
export interface EvalRun {
  at: string; sha: string; event: string; durationMs: number;
  aggregate: { score: number; checks: number; passedChecks: number; cases: number; passedCases: number };
  suites: Record<string, SuiteScore>;
  /** key `suite/id|check name` -> passed (only for non-fixture cases; fixtures are tracked as case-level `case:` keys). */
  checks: Record<string, boolean>;
  skills: { total: number; covered: number; uncovered: string[] };
  live?: { total: number; passed: number; flaky: number; durationMs: number };
  agent?: { skipped: true } | { verdict: string; confidence: number; correct: boolean; costUsd?: number };
}
export interface EvalHistory { version: 1; runs: EvalRun[] }
export interface Finding { severity: 'regression' | 'warning'; rule: string; message: string }

export const THRESHOLDS = { scoreDrop: 0.05, durationFactor: 2, window: 4 };

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function detect(history: EvalRun[], cur: EvalRun): Finding[] {
  const f: Finding[] = [];
  const prev = history[history.length - 1];
  const recent = history.slice(-THRESHOLDS.window);

  if (cur.aggregate.passedCases < cur.aggregate.cases) f.push({ severity: 'regression', rule: 'failing-cases', message: `${cur.aggregate.cases - cur.aggregate.passedCases} eval case(s) failing right now` });
  if (cur.skills.uncovered.length) f.push({ severity: 'regression', rule: 'skill-coverage', message: `skills without a graded eval case: ${cur.skills.uncovered.join(', ')}` });
  if (cur.live && (cur.live.passed < cur.live.total || cur.live.flaky > 0)) f.push({ severity: 'regression', rule: 'live-stability', message: `live @gate x3 on the real app: ${cur.live.passed}/${cur.live.total} passed, ${cur.live.flaky} flaky (app/locator drift)` });
  if (cur.agent && 'correct' in cur.agent && !cur.agent.correct) f.push({ severity: 'regression', rule: 'agent-drift', message: `triage agent verdict on the known fixture changed to "${cur.agent.verdict}" (${pct(cur.agent.confidence)})` });

  if (prev) {
    if (prev.aggregate.score - cur.aggregate.score > THRESHOLDS.scoreDrop) f.push({ severity: 'regression', rule: 'score-drop', message: `aggregate score ${pct(prev.aggregate.score)} -> ${pct(cur.aggregate.score)}` });
    const base = median(recent.map((r) => r.aggregate.score));
    if (recent.length >= 3 && base - cur.aggregate.score > THRESHOLDS.scoreDrop) f.push({ severity: 'regression', rule: 'score-below-median', message: `aggregate ${pct(cur.aggregate.score)} is below the median of the last ${recent.length} runs (${pct(base)})` });
    for (const [name, s] of Object.entries(cur.suites)) {
      const p = prev.suites[name];
      if (p && p.score - s.score > THRESHOLDS.scoreDrop) f.push({ severity: 'regression', rule: 'suite-score-drop', message: `suite "${name}" ${pct(p.score)} -> ${pct(s.score)}` });
      if (!p) f.push({ severity: 'warning', rule: 'new-suite', message: `suite "${name}" is new (no baseline)` });
    }
    for (const name of Object.keys(prev.suites)) if (!cur.suites[name]) f.push({ severity: 'regression', rule: 'suite-removed', message: `suite "${name}" no longer runs` });
    const flipped = Object.entries(cur.checks).filter(([k, ok]) => !ok && prev.checks[k] === true).map(([k]) => k);
    if (flipped.length) f.push({ severity: 'regression', rule: 'check-flipped', message: `${flipped.length} check(s) went pass -> fail: ${flipped.slice(0, 5).join('; ')}${flipped.length > 5 ? ' ...' : ''}` });
    if (cur.aggregate.checks < prev.aggregate.checks) f.push({ severity: 'regression', rule: 'checks-removed', message: `total checks decreased ${prev.aggregate.checks} -> ${cur.aggregate.checks} (a check was removed or weakened; confirm it is intentional)` });
    if (cur.live && prev.live && recent.length >= 3) {
      const m = median(recent.filter((r) => r.live).map((r) => r.live!.durationMs));
      if (m && cur.live.durationMs > m * THRESHOLDS.durationFactor) f.push({ severity: 'warning', rule: 'live-slow', message: `live run took ${(cur.live.durationMs / 1000).toFixed(0)}s vs median ${(m / 1000).toFixed(0)}s` });
    }
  }
  if (cur.agent && 'skipped' in cur.agent) f.push({ severity: 'warning', rule: 'agent-skipped', message: 'triage-agent drift check skipped (no ANTHROPIC_API_KEY)' });
  return f;
}

export function renderMarkdown(history: EvalRun[], cur: EvalRun, findings: Finding[]): string {
  const prev = history[history.length - 1];
  const d = (a: number, b?: number) => (b === undefined ? '-' : `${a - b >= 0 ? '+' : ''}${((a - b) * 100).toFixed(1)} pp`);
  const reg = findings.filter((x) => x.severity === 'regression');
  const l = [
    `# Weekly eval run - ${reg.length ? `❌ ${reg.length} regression(s)` : '✅ no drift'}`, '',
    `Aggregate score **${pct(cur.aggregate.score)}** (${d(cur.aggregate.score, prev?.aggregate.score)} vs previous) · ${cur.aggregate.passedChecks}/${cur.aggregate.checks} checks · ${cur.aggregate.passedCases}/${cur.aggregate.cases} cases · skills covered ${cur.skills.covered}/${cur.skills.total}${cur.live ? ` · live ${cur.live.passed}/${cur.live.total} (${cur.live.flaky} flaky)` : ''}`, '',
    '| suite | score | Δ vs previous | checks | cases |', '|---|---|---|---|---|',
    ...Object.entries(cur.suites).map(([n, s]) => `| ${n} | ${pct(s.score)} | ${d(s.score, prev?.suites[n]?.score)} | ${s.passed}/${s.checks} | ${s.cases} |`), '',
    '## Findings', '', findings.length ? findings.map((x) => `- ${x.severity === 'regression' ? '❌' : '⚠️'} **${x.rule}**: ${x.message}`).join('\n') : '_None._',
  ];
  return l.join('\n');
}

export function main(argv: string[]): number {
  const { values } = parseArgs({ args: argv, options: {
    current: { type: 'string' }, history: { type: 'string', default: join(process.env.DATA_DIR ?? '.', 'eval-history.json') },
    md: { type: 'string' }, result: { type: 'string' }, append: { type: 'boolean', default: false },
  } });
  if (!values.current) { console.error('usage: drift.ts --current eval-run.json [--history eval-history.json] [--md f] [--result f] [--append]'); return 2; }
  const cur = JSON.parse(readFileSync(values.current, 'utf8')) as EvalRun;
  const hist: EvalHistory = existsSync(values.history!) ? JSON.parse(readFileSync(values.history!, 'utf8')) : { version: 1, runs: [] };
  const findings = detect(hist.runs, cur);
  const md = renderMarkdown(hist.runs, cur, findings);
  const regressions = findings.filter((x) => x.severity === 'regression').length;
  if (values.md) writeFileSync(values.md, `${md}\n`);
  if (values.result) writeFileSync(values.result, JSON.stringify({ regressions, warnings: findings.length - regressions, findings }));
  console.log(md);
  if (values.append) {
    hist.runs.push(cur);
    hist.runs = hist.runs.slice(-200);
    writeFileSync(values.history!, `${JSON.stringify(hist)}\n`);
    return 0;
  }
  return regressions ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));

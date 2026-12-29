/**
 * Appends one CI run's per-test outcomes to the long-lived history JSON (branch `ci-data`).
 * Deterministic, no network. Usage:
 *   tsx tooling/flaky/record.ts <playwright-results.json>[,<more.json>] --history results-history.json \
 *     --run-id 123 --attempt 1 --run-number 7 --sha abc --branch main --event push --workflow "PR gate" \
 *     --started-at 2026-01-01T00:00:00Z --duration-ms 90000
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { appendRun, loadHistory, prune, saveHistory } from './store.ts';
import type { Outcome, RunRecord, TestRecord } from './types.ts';

interface PwResult { status: string; duration?: number }
interface PwTest { projectName?: string; status: 'expected' | 'unexpected' | 'flaky' | 'skipped'; results: PwResult[] }
interface PwSpec { title: string; file: string; tests: PwTest[] }
interface PwSuite { specs?: PwSpec[]; suites?: PwSuite[] }
export interface PwReport { suites?: PwSuite[] }

function* specs(suites: PwSuite[] = []): Generator<PwSpec> {
  for (const s of suites) { yield* (s.specs ?? []); yield* specs(s.suites); }
}

export function outcomeOf(status: PwTest['status']): Outcome {
  return status === 'expected' ? 'p' : status === 'flaky' ? 'x' : status === 'skipped' ? 's' : 'f';
}

/** Per-test outcomes of one Playwright JSON report. Duplicate ids (same title twice in a file) get a `#n` suffix. */
export function extractTests(report: PwReport): Record<string, TestRecord> {
  const out: Record<string, TestRecord> = {};
  for (const spec of specs(report.suites)) {
    for (const t of spec.tests) {
      const base = `${t.projectName ?? 'default'}|${spec.file}|${spec.title}`;
      let id = base, n = 1;
      while (out[id]) id = `${base} #${++n}`;
      const last = t.results[t.results.length - 1];
      out[id] = { s: outcomeOf(t.status), d: Math.round(last?.duration ?? 0), r: Math.max(0, t.results.length - 1) };
    }
  }
  return out;
}

const SEVERITY: Record<Outcome, number> = { f: 3, x: 2, p: 1, s: 0 };

/** Merges several reports of the same CI run (e.g. gate job + API job). On a duplicate id the worse outcome wins. */
export function mergeTests(into: Record<string, TestRecord>, from: Record<string, TestRecord>): void {
  for (const [id, t] of Object.entries(from)) {
    if (!into[id] || SEVERITY[t.s] > SEVERITY[into[id].s]) into[id] = t;
  }
}

export function totalsOf(tests: Record<string, TestRecord>): RunRecord['totals'] {
  const t = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const r of Object.values(tests)) {
    if (r.s === 'p') t.passed++; else if (r.s === 'f') t.failed++; else if (r.s === 'x') t.flaky++; else t.skipped++;
  }
  return t;
}

export function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      history: { type: 'string', default: join(process.env.DATA_DIR ?? '.', 'results-history.json') },
      'run-id': { type: 'string' }, attempt: { type: 'string', default: '1' }, 'run-number': { type: 'string', default: '0' },
      sha: { type: 'string', default: '' }, branch: { type: 'string', default: '' }, event: { type: 'string', default: '' },
      workflow: { type: 'string', default: '' }, 'started-at': { type: 'string' }, 'duration-ms': { type: 'string', default: '0' },
    },
  });
  const files = (positionals[0] ?? '').split(',').filter(Boolean);
  if (!files.length || !values['run-id']) { console.error('usage: record.ts <results.json[,more.json]> --run-id <id> [--history file] ...'); return 2; }
  const tests: Record<string, TestRecord> = {};
  for (const f of files) {
    try { mergeTests(tests, extractTests(JSON.parse(readFileSync(f, 'utf8')))); } catch (e) { console.error(`skip ${f}: ${(e as Error).message}`); }
  }
  if (!Object.keys(tests).length) { console.error('No tests found in the given reports; nothing recorded.'); return 3; }
  const run: RunRecord = {
    runId: Number(values['run-id']), attempt: Number(values.attempt), runNumber: Number(values['run-number']),
    sha: values.sha!.slice(0, 12), branch: values.branch!, event: values.event!, workflow: values.workflow!,
    startedAt: values['started-at'] ?? new Date().toISOString(), durationMs: Number(values['duration-ms']),
    totals: totalsOf(tests), tests,
  };
  const h = loadHistory(values.history!);
  const added = appendRun(h, run);
  const dropped = prune(h);
  saveHistory(values.history!, h);
  console.log(`${added ? 'Recorded' : 'Duplicate, skipped'} run ${run.runId}#${run.attempt} (${run.workflow}, ${run.branch}/${run.event}): ${JSON.stringify(run.totals)}; history now ${h.runs.length} runs${dropped ? `, pruned ${dropped}` : ''}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));

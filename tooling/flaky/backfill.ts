/**
 * One-off seeding of the history from past GitHub runs (needs the `gh` CLI + GH_TOKEN). Runs whose artifacts have
 * expired are skipped. Usage: tsx tooling/flaky/backfill.ts --limit 30 [--workflows "PR gate,Nightly full suite"]
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { extractTests, mergeTests, totalsOf } from './record.ts';
import { appendRun, loadHistory, prune, saveHistory } from './store.ts';
import type { RunRecord, TestRecord } from './types.ts';

function gh(args: string[]) {
  return spawnSync('gh', args, { encoding: 'utf8' });
}

function findResults(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? findResults(p) : n === 'playwright-results.json' ? [p] : [];
  });
}

const { values } = parseArgs({ options: {
  limit: { type: 'string', default: '20' },
  workflows: { type: 'string', default: 'PR gate,Nightly full suite' },
  history: { type: 'string', default: join(process.env.DATA_DIR ?? '.', 'results-history.json') },
} });
const h = loadHistory(values.history!);
let added = 0;
for (const wf of values.workflows!.split(',')) {
  const list = gh(['run', 'list', '--workflow', wf, '--status', 'completed', '--limit', values.limit!, '--json', 'databaseId,attempt,number,headSha,headBranch,event,workflowName,startedAt,updatedAt']);
  if (list.status !== 0) { console.error(`cannot list "${wf}": ${list.stderr.trim()}`); continue; }
  for (const r of JSON.parse(list.stdout) as Array<Record<string, string | number>>) {
    const dir = mkdtempSync(join(tmpdir(), 'bf-'));
    const dl = gh(['run', 'download', String(r.databaseId), '--pattern', 'playwright-report*', '--pattern', 'results-*', '--dir', dir]);
    const files = dl.status === 0 ? findResults(dir) : [];
    if (!files.length) { console.log(`skip run ${r.databaseId}: no result files (artifacts expired or not uploaded)`); continue; }
    const tests: Record<string, TestRecord> = {};
    for (const f of files) mergeTests(tests, extractTests(JSON.parse(readFileSync(f, 'utf8'))));
    const run: RunRecord = {
      runId: Number(r.databaseId), attempt: Number(r.attempt), runNumber: Number(r.number), sha: String(r.headSha).slice(0, 12),
      branch: String(r.headBranch), event: String(r.event), workflow: String(r.workflowName), startedAt: String(r.startedAt),
      durationMs: Math.max(0, new Date(String(r.updatedAt)).getTime() - new Date(String(r.startedAt)).getTime()), totals: totalsOf(tests), tests,
    };
    if (appendRun(h, run)) { added++; console.log(`backfilled ${wf} #${run.runNumber} (${run.branch}/${run.event}) ${JSON.stringify(run.totals)}`); }
  }
}
prune(h);
saveHistory(values.history!, h);
console.log(`Backfill done: ${added} runs added, history has ${h.runs.length}.`);

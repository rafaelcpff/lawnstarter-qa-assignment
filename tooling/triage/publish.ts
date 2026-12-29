/**
 * Publishes triage results to GitHub (issues + optional PR comment) via the `gh` CLI.
 * Dry-run unless --publish is passed. De-duplicates by fingerprint marker in the issue body.
 */
import { spawnSync } from 'node:child_process';
import type { FinalTriage } from './types.ts';

const MARK = (fp: string) => `<!-- triage-fingerprint:${fp} -->`;
const LABELS: Record<string, { color: string; description: string }> = {
  bug: { color: 'd73a4a', description: 'Genuine product bug found by E2E triage' },
  'test-maintenance': { color: 'fbca04', description: 'Test-side failure: fix the test' },
  P0: { color: 'b60205', description: 'Critical: customers blocked or wrongly charged' },
  P1: { color: 'd93f0b', description: 'High: core flow broken / silent wrong result' },
  P2: { color: 'fbca04', description: 'Medium: non-critical flow or workaround exists' },
  P3: { color: '0e8a16', description: 'Low: cosmetic / edge case' },
  'needs-triage': { color: 'c5def5', description: 'Agent could not decide: human review' },
};

function gh(args: string[], input?: string) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

export function issueBody(t: FinalTriage, runUrl?: string): string {
  return [
    MARK(t.fingerprint), '',
    `**Verdict:** \`${t.verdict}\`${t.severity ? ` - **${t.severity}**` : ''} (confidence ${(t.confidence * 100).toFixed(0)}%, source: ${t.source})`,
    `**Test:** ${t.title} ${t.tags.map((x) => `\`${x}\``).join(' ')}`,
    runUrl ? `**Run:** ${runUrl}` : '', '',
    '### Reasoning', t.reasoning, '',
    '### Evidence', ...t.evidence.map((e) => `- ${e}`), '',
    '### Suggested action', t.suggestedAction,
    t.guardrails.length ? `\n_Policy adjustments:_ ${t.guardrails.join('; ')}` : '',
    '\n_Created by the failure-triage workflow. Verify before acting - the agent can be wrong._',
  ].filter((l) => l !== '').join('\n');
}

export function publish(results: FinalTriage[], opts: { dryRun: boolean; runUrl?: string; pr?: string }): string[] {
  const log: string[] = [];
  for (const t of results) {
    const labels = t.verdict === 'product-bug' ? ['bug', t.severity as string] : t.verdict === 'test-side' ? ['test-maintenance'] : t.verdict === 'unknown' ? ['needs-triage'] : [];
    if (!labels.length) { log.push(`skip ${t.fingerprint} (${t.verdict}): no issue for environmental/flaky`); continue; }
    const title = `[${t.verdict === 'product-bug' ? t.severity : t.verdict}] ${t.title}`;
    if (opts.dryRun) { log.push(`DRY-RUN would file/update: "${title}" labels=${labels.join(',')}`); continue; }
    for (const l of labels) { const c = LABELS[l]; if (c) gh(['label', 'create', l, '--color', c.color, '--description', c.description, '--force']); }
    const found = JSON.parse(gh(['issue', 'list', '--state', 'open', '--search', `${t.fingerprint} in:body`, '--json', 'number', '--limit', '1']) || '[]') as Array<{ number: number }>;
    if (found.length) {
      gh(['issue', 'comment', String(found[0].number), '--body-file', '-'], issueBody(t, opts.runUrl));
      log.push(`commented on #${found[0].number} (${t.fingerprint})`);
    } else {
      const url = gh(['issue', 'create', '--title', title, '--label', labels.join(','), '--body-file', '-'], issueBody(t, opts.runUrl));
      log.push(`created ${url}`);
    }
  }
  if (opts.pr && !opts.dryRun) gh(['pr', 'comment', opts.pr, '--body-file', '-'], renderMarkdown(results, opts.runUrl));
  return log;
}

export function renderMarkdown(results: FinalTriage[], runUrl?: string, meta = ''): string {
  const icon: Record<string, string> = { 'product-bug': '🐞', 'test-side': '🧪', environmental: '🌩️', flaky: '🎲', unknown: '❓' };
  const rows = results.map((t) => `| ${icon[t.verdict]} ${t.verdict}${t.severity ? ` **${t.severity}**` : ''} | ${t.title} | ${(t.confidence * 100).toFixed(0)}% | ${t.reasoning.replace(/\|/g, '/').replace(/\n/g, ' ')} |`);
  return ['## E2E failure triage', runUrl ? `Run: ${runUrl}` : '', meta, '', '| Verdict | Test | Conf. | Reasoning |', '|---|---|---|---|', ...rows,
    ...results.filter((t) => t.guardrails.length).map((t) => `\n> **Policy** (${t.title}): ${t.guardrails.join('; ')}`)].join('\n');
}

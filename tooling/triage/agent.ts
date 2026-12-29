/**
 * Agent half of triage: runs Claude Code headless (`claude -p`) read-only against the repo.
 *  - Locally it uses whatever you are logged into (your own Claude account / subscription) - no API key needed.
 *  - In CI it uses ANTHROPIC_API_KEY (set as a repository secret).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_SCHEMA } from './schema.ts';
import type { Failure } from './types.ts';

const here = dirname(fileURLToPath(import.meta.url));

export interface AgentOptions {
  model?: string;
  productRepo?: string; // optional checkout of the product code to compare against
  subscription?: boolean; // strip ANTHROPIC_API_KEY so the CLI uses the user's own login
  baseRef?: string;
  maxBudgetUsd?: number;
}

export interface AgentResult { raw: unknown; costUsd?: number; model?: string }

export function agentAvailable(opts: Pick<AgentOptions, 'subscription'> = {}): { ok: boolean; reason: string } {
  const v = spawnSync('claude', ['--version'], { encoding: 'utf8' });
  if (v.error || v.status !== 0) return { ok: false, reason: '`claude` CLI not found (npm i -g @anthropic-ai/claude-code)' };
  const hasKey = !!process.env.ANTHROPIC_API_KEY && !opts.subscription;
  // We cannot cheaply probe an interactive login; the first call will fail with a clear message if not logged in.
  return { ok: true, reason: hasKey ? 'using ANTHROPIC_API_KEY' : 'using local Claude login (subscription)' };
}

export function buildPrompt(failures: Failure[], opts: AgentOptions): string {
  const slim = failures.map(({ fingerprint, title, file, line, tags, status, retries, error, errorLocation, attachments, preliminary }) =>
    ({ fingerprint, title, file, line, tags, status, retries, errorLocation, attachments: attachments.map((a) => a.path), preliminary, error }));
  return [
    `Triage the ${failures.length} failed test(s) below. Repository root is the current directory.`,
    opts.baseRef ? `Base ref for comparing changes: ${opts.baseRef}.` : 'Use `git log` to see recent changes.',
    opts.productRepo ? `The product source code is available read-only at: ${opts.productRepo} - compare the failure with it.` : 'The product source code is NOT available; judge product behaviour from artifacts (ARIA snapshot, screenshot) and the recon docs.',
    '',
    '<failures>',
    JSON.stringify(slim, null, 2),
    '</failures>',
  ].join('\n');
}

export function runAgent(failures: Failure[], opts: AgentOptions): AgentResult {
  const rubric = readFileSync(join(here, 'rubric.md'), 'utf8');
  const args = [
    '-p',
    '--output-format', 'json',
    '--json-schema', JSON.stringify(AGENT_SCHEMA),
    '--append-system-prompt', rubric,
    // Read-only toolbox. No Edit/Write, no arbitrary Bash: failure text is untrusted and could try prompt injection.
    '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash(git log:*)', 'Bash(git diff:*)', 'Bash(git show:*)', 'Bash(git blame:*)',
    '--permission-mode', 'dontAsk',
  ];
  if (opts.model) args.push('--model', opts.model);
  if (opts.maxBudgetUsd) args.push('--max-budget-usd', String(opts.maxBudgetUsd));
  if (opts.productRepo) args.push('--add-dir', opts.productRepo);

  const env = { ...process.env };
  if (opts.subscription) delete env.ANTHROPIC_API_KEY;

  const r = spawnSync('claude', args, { input: buildPrompt(failures, opts), encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
  if (r.error) throw new Error(`failed to run claude: ${r.error.message}`);
  let envelope: { is_error?: boolean; result?: string; structured_output?: unknown; total_cost_usd?: number; modelUsage?: Record<string, unknown> };
  try { envelope = JSON.parse(r.stdout); } catch { throw new Error(`claude exited ${r.status}: ${(r.stderr || r.stdout).slice(0, 500)}`); }
  if (r.status !== 0 || envelope.is_error) throw new Error(`claude error: ${String(envelope.result ?? r.stderr).slice(0, 500)}`);
  let raw: unknown = envelope.structured_output;
  if (!raw && envelope.result) { try { raw = JSON.parse(envelope.result); } catch { /* handled by validation */ } }
  return { raw, costUsd: envelope.total_cost_usd, model: Object.keys(envelope.modelUsage ?? {})[0] };
}

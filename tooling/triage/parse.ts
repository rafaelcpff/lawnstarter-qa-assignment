/**
 * Deterministic half of failure triage: parse Playwright's JSON report, fingerprint failures
 * and give a first, rule-based verdict. No network, no LLM - fully unit-testable (see `npm run evals -- triage`).
 */
import { createHash } from 'node:crypto';
import type { Failure, Verdict } from './types.ts';

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const MAX_ERROR = 3000;

interface PwResult { status: string; retry: number; error?: { message?: string; stack?: string; location?: { file: string; line: number } }; errors?: Array<{ message?: string }>; attachments?: Array<{ name: string; path?: string }> }
interface PwTest { status: 'expected' | 'unexpected' | 'flaky' | 'skipped'; results: PwResult[] }
interface PwSpec { title: string; file: string; line: number; tags?: string[]; tests: PwTest[] }
interface PwSuite { specs?: PwSpec[]; suites?: PwSuite[] }
export interface PwReport { suites?: PwSuite[] }

const RULES: Array<{ verdict: Verdict; confidence: 'high' | 'medium'; signal: string; re: RegExp }> = [
  // Environment: the app/network/browser was not usable, the test logic never got a fair chance.
  { verdict: 'environmental', confidence: 'high', signal: 'network error', re: /net::ERR_|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|getaddrinfo/ },
  { verdict: 'environmental', confidence: 'high', signal: 'navigation timeout', re: /page\.goto: Timeout|Timeout \d+ms exceeded.*navigat|waiting for navigation/i },
  { verdict: 'environmental', confidence: 'high', signal: 'gateway/5xx from environment', re: /\b(502|503|504)\b.*(Bad Gateway|Service Unavailable|Gateway Time-?out)|Bad Gateway|Service Unavailable/i },
  { verdict: 'environmental', confidence: 'medium', signal: 'rate limited', re: /\b429\b|Too Many Requests|rate.?limit/i },
  { verdict: 'environmental', confidence: 'high', signal: 'browser/runner crash', re: /browserType\.launch|Target (page, context or )?browser has been closed|Browser closed|Executable doesn't exist/i },
  // Test-side: our locators/code are wrong or brittle.
  { verdict: 'test-side', confidence: 'high', signal: 'strict mode violation (ambiguous locator)', re: /strict mode violation/ },
  { verdict: 'test-side', confidence: 'high', signal: 'test code exception', re: /\b(TypeError|ReferenceError|SyntaxError): /},
  { verdict: 'test-side', confidence: 'medium', signal: 'element not actionable (overlay/unstable)', re: /intercepts pointer events|element is not stable|element is outside of the viewport|not enabled/i },
  // An *action* (click/fill/...) that times out waiting for its element means the test cannot find its control.
  // A failed web-first *assertion* (expect(...)) is different: the page may legitimately lack the expected outcome.
  { verdict: 'test-side', confidence: 'medium', signal: 'action timed out waiting for locator', re: /locator\.(click|fill|check|uncheck|press|type|hover|dblclick|selectOption|setInputFiles): (Test )?[Tt]imeout/ },
  // Product-suspect: the page loaded and an *outcome* assertion disagreed.
  { verdict: 'unknown', confidence: 'medium', signal: 'outcome assertion mismatch (product bug candidate)', re: /expect\(.*\)\.(toHaveURL|toHaveText|toContainText|toHaveValue|toHaveCount|toBeVisible|toBeEnabled|toHaveAttribute|not\.toBe)|Expected (string|pattern|substring)|Received (string|pattern)/s },
];

export function strip(s: string): string { return s.replace(ANSI, ''); }

/** Stable id for "the same failure": test title + first error line with volatile tokens removed. */
export function fingerprint(title: string, error: string): string {
  const firstLine = strip(error).split('\n').find((l) => l.trim()) ?? '';
  const normalized = firstLine
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b[A-Z0-9]{12,}\b/g, '<id>')
    .replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?/g, '<ts>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
  return createHash('sha1').update(`${title}|${normalized}`).digest('hex').slice(0, 12);
}

export function classify(error: string, status: Failure['status']): Failure['preliminary'] {
  if (status === 'flaky') return { verdict: 'flaky', confidence: 'high', signals: ['passed on retry'] };
  const hits = RULES.filter((r) => r.re.test(error));
  if (!hits.length) return { verdict: 'unknown', confidence: 'low', signals: ['no known signature'] };
  // Priority: environmental > test-side > product-candidate: an unreachable env must not be blamed on the product.
  const order: Verdict[] = ['environmental', 'test-side', 'unknown'];
  const best = [...hits].sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict))[0];
  return { verdict: best.verdict, confidence: best.confidence, signals: hits.map((h) => h.signal) };
}

function* specs(suites: PwSuite[] = []): Generator<PwSpec> {
  for (const s of suites) { yield* (s.specs ?? []); yield* specs(s.suites); }
}

export function parseReport(report: PwReport): { failures: Failure[]; total: number; passed: number } {
  const failures: Failure[] = [];
  let total = 0, passed = 0;
  for (const spec of specs(report.suites)) {
    for (const t of spec.tests) {
      total++;
      if (t.status === 'expected') { passed++; continue; }
      if (t.status === 'skipped') continue;
      const last = t.results[t.results.length - 1];
      const raw = strip([last?.error?.message, ...(last?.errors ?? []).map((e) => e.message)].filter(Boolean).join('\n')) || '(no error message)';
      const error = raw.length > MAX_ERROR ? `${raw.slice(0, MAX_ERROR)}\n...[truncated]` : raw;
      const status: Failure['status'] = t.status === 'flaky' ? 'flaky' : last?.status === 'timedOut' ? 'timedOut' : last?.status === 'interrupted' ? 'interrupted' : 'failed';
      const loc = last?.error?.location;
      failures.push({
        fingerprint: fingerprint(spec.title, error),
        title: spec.title,
        file: spec.file,
        line: spec.line,
        // Playwright's JSON reporter drops the leading '@' of tags; normalise so '@gate' is '@gate' everywhere.
        tags: (spec.tags ?? []).map((x) => (x.startsWith('@') ? x : `@${x}`)),
        status,
        retries: Math.max(0, t.results.length - 1),
        error,
        errorLocation: loc ? `${loc.file}:${loc.line}` : undefined,
        attachments: (last?.attachments ?? []).filter((a) => a.path).map((a) => ({ name: a.name, path: a.path as string })),
        preliminary: classify(error, status),
      });
    }
  }
  return { failures, total, passed };
}

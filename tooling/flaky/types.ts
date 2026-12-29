/** Outcome of one test in one CI run. p = passed, f = failed, x = flaky inside the run (failed, then passed on retry), s = skipped. */
export type Outcome = 'p' | 'f' | 'x' | 's';

export interface TestRecord { s: Outcome; d: number; r: number } // status, duration ms (last attempt), retries used

export interface RunRecord {
  runId: number;
  attempt: number;
  runNumber: number;
  sha: string;
  branch: string;
  event: string; // pull_request | push | schedule | workflow_dispatch
  workflow: string; // "PR gate" | "Nightly full suite" | ...
  startedAt: string; // ISO
  durationMs: number;
  totals: { passed: number; failed: number; flaky: number; skipped: number };
  /** key = "<project>|<file>|<title>" (no line numbers, so ids survive edits) */
  tests: Record<string, TestRecord>;
}

export interface History { version: 1; runs: RunRecord[] }

export type Scope = 'main' | 'pr' | 'all';
export type Classification = 'stable-pass' | 'stable-fail' | 'flaky' | 'watch' | 'insufficient-data';

export interface TestStats {
  id: string;
  samples: number;
  passed: number;
  failed: number;
  flakyInRun: number;
  flips: number;
  flipRate: number;
  retryFlakyRate: number;
  score: number; // max(flipRate, retryFlakyRate)
  classification: Classification;
  meanMs: number;
  p95Ms: number;
  lastOutcomes: Outcome[]; // oldest -> newest, max 20
}

export interface FlakyReport {
  generatedAt: string;
  windowDays: number;
  scope: Scope;
  minSamples: number;
  threshold: number;
  runsConsidered: number;
  counts: Record<Classification, number>;
  tests: TestStats[]; // sorted: flaky/watch by score desc, then stable-fail, then the rest
}

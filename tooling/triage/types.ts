export type Verdict = 'product-bug' | 'test-side' | 'environmental' | 'flaky' | 'unknown';
export type Severity = 'P0' | 'P1' | 'P2' | 'P3';

export interface Failure {
  fingerprint: string;
  title: string;
  file: string;
  line: number;
  tags: string[];
  status: 'failed' | 'timedOut' | 'flaky' | 'interrupted';
  retries: number;
  error: string; // ANSI-stripped, truncated
  errorLocation?: string; // file:line inside the repo where the error was raised
  attachments: { name: string; path: string }[];
  /** Deterministic first opinion, produced without any LLM. */
  preliminary: { verdict: Verdict; confidence: 'high' | 'medium' | 'low'; signals: string[] };
}

export interface Triage {
  fingerprint: string;
  verdict: Verdict;
  confidence: number; // 0..1
  severity: Severity | null; // required iff verdict === 'product-bug'
  reasoning: string;
  evidence: string[]; // file:line, artifact paths, commit shas
  suggestedAction: string;
}

export interface FinalTriage extends Triage {
  title: string;
  tags: string[];
  source: 'agent' | 'deterministic';
  guardrails: string[]; // deterministic adjustments applied to the agent output
}

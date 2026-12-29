import type { Failure, FinalTriage, Severity, Triage } from './types.ts';

const VERDICTS = ['product-bug', 'test-side', 'environmental', 'flaky', 'unknown'];
const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];

/** JSON Schema handed to `claude --json-schema` so the agent must answer in a machine-readable shape. */
export const AGENT_SCHEMA = {
  type: 'object',
  required: ['triages'],
  properties: {
    triages: {
      type: 'array',
      items: {
        type: 'object',
        required: ['fingerprint', 'verdict', 'confidence', 'severity', 'reasoning', 'evidence', 'suggestedAction'],
        properties: {
          fingerprint: { type: 'string' },
          verdict: { enum: VERDICTS },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          severity: { enum: [...SEVERITIES, null], description: 'Required when verdict is product-bug, otherwise null' },
          reasoning: { type: 'string' },
          evidence: { type: 'array', items: { type: 'string' } },
          suggestedAction: { type: 'string' },
        },
      },
    },
  },
} as const;

/** Never trust model output: validate shape and invariants, return readable errors. */
export function validateAgentOutput(raw: unknown, failures: Failure[]): { ok: true; triages: Triage[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const list = (raw as { triages?: unknown })?.triages;
  if (!Array.isArray(list)) return { ok: false, errors: ['`triages` is not an array'] };
  const known = new Set(failures.map((f) => f.fingerprint));
  const seen = new Set<string>();
  for (const t of list as Triage[]) {
    const id = t?.fingerprint;
    if (!known.has(id)) errors.push(`unknown fingerprint ${id}`);
    if (seen.has(id)) errors.push(`duplicate fingerprint ${id}`);
    seen.add(id);
    if (!VERDICTS.includes(t.verdict)) errors.push(`${id}: bad verdict ${t.verdict}`);
    if (typeof t.confidence !== 'number' || t.confidence < 0 || t.confidence > 1) errors.push(`${id}: bad confidence`);
    if (t.verdict === 'product-bug' && !SEVERITIES.includes(t.severity as string)) errors.push(`${id}: product-bug requires severity P0-P3`);
    if (t.verdict !== 'product-bug' && t.severity !== null && t.severity !== undefined) errors.push(`${id}: severity only allowed for product-bug`);
    if (!t.reasoning || !Array.isArray(t.evidence) || !t.suggestedAction) errors.push(`${id}: missing reasoning/evidence/suggestedAction`);
  }
  for (const id of known) if (!seen.has(id)) errors.push(`missing triage for ${id}`);
  return errors.length ? { ok: false, errors } : { ok: true, triages: list as Triage[] };
}

const RANK: Record<Severity, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/**
 * Deterministic guardrails applied AFTER the agent. The LLM proposes, policy disposes:
 *  1. A product-bug that breaks a @gate test (revenue-critical path) is at least P1.
 *  2. A product-bug claim with confidence < 0.6 is downgraded to `unknown` (needs a human) - no P-label on guesses.
 *  3. If the deterministic layer saw a *high-confidence environmental* signature and the agent says product-bug
 *     with confidence < 0.85, trust the environment verdict (the env was down; the product wasn't really exercised).
 */
export function applyGuardrails(t: Triage, f: Failure): FinalTriage {
  const out: FinalTriage = { ...t, title: f.title, tags: f.tags, source: 'agent', guardrails: [] };
  if (out.verdict === 'product-bug' && out.confidence < 0.6) {
    out.guardrails.push(`confidence ${out.confidence} < 0.6: product-bug downgraded to unknown (human review)`);
    out.verdict = 'unknown'; out.severity = null;
  }
  if (out.verdict === 'product-bug' && f.preliminary.verdict === 'environmental' && f.preliminary.confidence === 'high' && out.confidence < 0.85) {
    out.guardrails.push('high-confidence environmental signature overrides low-confidence product-bug');
    out.verdict = 'environmental'; out.severity = null;
  }
  if (out.verdict === 'product-bug' && out.severity && f.tags.includes('@gate') && RANK[out.severity] > RANK.P1) {
    out.guardrails.push(`@gate test failure: severity raised ${out.severity} -> P1`);
    out.severity = 'P1';
  }
  return out;
}

/** Used when no agent is available (no key / not logged in / --no-agent). */
export function deterministicTriage(f: Failure): FinalTriage {
  const p = f.preliminary;
  const verdict: Verdict2 = p.verdict;
  return {
    fingerprint: f.fingerprint, title: f.title, tags: f.tags, source: 'deterministic', guardrails: [],
    verdict,
    confidence: p.confidence === 'high' ? 0.7 : p.confidence === 'medium' ? 0.5 : 0.2,
    severity: null, // never invent a P-level without the agent's code comparison
    reasoning: `Rule-based only: ${p.signals.join('; ')}.`,
    evidence: f.errorLocation ? [f.errorLocation] : [],
    suggestedAction: verdict === 'unknown' ? 'Needs human or agent review: possible product bug (outcome assertion failed).' : verdict === 'environmental' ? 'Check dev environment health and re-run.' : verdict === 'test-side' ? 'Fix locator/test code; see error location.' : 'Quarantine/stabilise: passed on retry.',
  };
}
type Verdict2 = FinalTriage['verdict'];

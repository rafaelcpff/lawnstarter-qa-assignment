import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { History, RunRecord } from './types.ts';

export const MAX_RUNS = 500;
export const MAX_DAYS = 90;

export function loadHistory(path: string): History {
  if (!existsSync(path)) return { version: 1, runs: [] };
  const h = JSON.parse(readFileSync(path, 'utf8')) as History;
  if (h.version !== 1 || !Array.isArray(h.runs)) throw new Error(`${path}: unsupported history format`);
  return h;
}

export function saveHistory(path: string, h: History): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(h)}\n`);
}

/** Idempotent append keyed by runId+attempt (workflow events can be delivered twice). Returns false when it was a duplicate. */
export function appendRun(h: History, run: RunRecord): boolean {
  if (h.runs.some((r) => r.runId === run.runId && r.attempt === run.attempt && r.workflow === run.workflow)) return false;
  h.runs.push(run);
  h.runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return true;
}

/** Keeps the file small: drop runs older than MAX_DAYS and beyond MAX_RUNS (oldest first). */
export function prune(h: History, now = new Date()): number {
  const before = h.runs.length;
  const cutoff = new Date(now.getTime() - MAX_DAYS * 864e5).toISOString();
  h.runs = h.runs.filter((r) => r.startedAt >= cutoff).slice(-MAX_RUNS);
  return before - h.runs.length;
}

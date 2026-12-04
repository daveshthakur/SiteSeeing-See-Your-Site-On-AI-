import { LIMITS_SNAPSHOT } from '../config/limits.ts';
import { HONEST_LIMITS_COPY, METHODOLOGY_NOTES } from '../config/methodology.ts';
import { detectGaps } from '../analysis/gaps.ts';
import { summarizeRun } from '../analysis/summarize.ts';
import type { AuditRun, FixAction, WorkspaceStore } from '../analysis/types.ts';

export function buildRunJsonExport(run: AuditRun, fixes: FixAction[] = []) {
  const summary = summarizeRun(run);
  const gaps = detectGaps(run, summary);
  return {
    exportedAt: new Date().toISOString(),
    product: 'Sightline',
    honestLimits: HONEST_LIMITS_COPY,
    configLimits: LIMITS_SNAPSHOT,
    methodology: METHODOLOGY_NOTES,
    run,
    summary,
    gaps,
    fixes,
  };
}

export function buildWorkspaceJsonExport(store: WorkspaceStore) {
  return {
    exportedAt: new Date().toISOString(),
    product: 'Sightline',
    version: store.version,
    brand: store.brand,
    prompts: store.prompts,
    runs: store.runs,
    fixes: store.fixes,
  };
}

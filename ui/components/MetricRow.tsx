import { ArrowUpRight } from 'lucide-react';
import type { EvidenceMetric } from '../../analysis/types.ts';
import { MethodologyNote } from './MethodologyNote.tsx';

interface MetricRowProps {
  metric: EvidenceMetric;
  onInspect: (title: string, answerIds: string[]) => void;
}

export function MetricRow({ metric, onInspect }: MetricRowProps) {
  const hasAny = metric.denominator > 0;
  const allIds = [...metric.supportingAnswerIds, ...metric.missingAnswerIds];

  return (
    <div className="flex flex-col justify-between border-b border-[var(--border-hairline)] py-5 last:border-b-0 sm:flex-row sm:items-start sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="font-sans text-sm font-semibold text-[var(--text-primary)]">
            {metric.label}
          </h3>
          {metric.smallSampleWarning && (
            <span className="font-mono-data text-xs text-[var(--signal-caution)]">
              Small sample · directional only
            </span>
          )}
        </div>

        <p className="font-mono-data mt-1.5 text-2xl font-medium tracking-tight text-[var(--text-primary)]">
          {metric.countText}
        </p>

        <MethodologyNote methodologyKey={metric.methodologyKey} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3 sm:mt-0 sm:shrink-0">
        {metric.supportingAnswerIds.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onInspect(`${metric.label} — matching (${metric.countText})`, metric.supportingAnswerIds)
            }
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap transition-colors duration-150"
          >
            <span>Inspect matching ({metric.supportingAnswerIds.length})</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          </button>
        )}

        {metric.missingAnswerIds.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onInspect(
                `${metric.label} — absent (${metric.missingAnswerIds.length} of ${metric.denominator})`,
                metric.missingAnswerIds
              )
            }
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap transition-colors duration-150"
          >
            <span>Absent ({metric.missingAnswerIds.length})</span>
          </button>
        )}

        {!hasAny && allIds.length === 0 && (
          <span className="text-xs text-[var(--text-muted)]">No answers in scope</span>
        )}
      </div>
    </div>
  );
}

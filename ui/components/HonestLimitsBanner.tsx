import { HONEST_LIMITS_COPY } from '../../config/methodology.ts';

interface HonestLimitsBannerProps {
  totalAnswers?: number;
  compact?: boolean;
}

export function HonestLimitsBanner({ totalAnswers, compact = false }: HonestLimitsBannerProps) {
  const isSmallSample = typeof totalAnswers === 'number' && totalAnswers > 0 && totalAnswers < 10;

  return (
    <aside
      aria-label="Honest measurement limits"
      className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 text-xs leading-relaxed text-[var(--text-secondary)]"
    >
      <div className="flex flex-col gap-1.5">
        <p className="font-medium text-[var(--text-primary)]">
          Honest limits
          {isSmallSample && (
            <span className="font-mono-data ml-2 font-normal text-[var(--signal-caution)]">
              · Small sample (n = {totalAnswers})
            </span>
          )}
        </p>
        <p className="max-w-[78ch]">{HONEST_LIMITS_COPY.apiVsChat}</p>
        {!compact && <p className="max-w-[78ch] text-[var(--text-muted)]">{HONEST_LIMITS_COPY.smallSample}</p>}
      </div>
    </aside>
  );
}

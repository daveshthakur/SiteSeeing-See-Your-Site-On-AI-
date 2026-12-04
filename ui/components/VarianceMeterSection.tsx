import { formatOfCount, formatRangeDecimal, formatRangePct } from '../../analysis/dashboard.ts';
import type { PromptVarianceRow } from '../../analysis/variance.ts';
import { ModeTag } from './ModeTag.tsx';

interface VarianceMeterSectionProps {
  rows: PromptVarianceRow[];
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

export function VarianceMeterSection({ rows, onInspectEvidence }: VarianceMeterSectionProps) {
  const answeredRows = rows.filter((r) => r.dots.length > 0);

  return (
    <section aria-labelledby="variance-meter-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2
            id="variance-meter-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            Variance Meter
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Every dot is one saved sample for that prompt. Filled = brand named; hollow = brand
            absent. Click any dot or number to read the raw answer.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--signal-present)]"
            />
            <span>Brand named</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--signal-absent)] bg-transparent"
            />
            <span>Not named</span>
          </span>
        </div>
      </div>

      {answeredRows.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-xs text-[var(--text-muted)]">
          No answered prompts yet. Run live checks or paste answers to see sample-by-sample
          variance per prompt.
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          {answeredRows.map((row) => {
            const stabilityTone =
              row.stability === 'consistent'
                ? 'text-[var(--signal-present)]'
                : row.stability === 'mixed'
                  ? 'text-[var(--signal-caution)]'
                  : 'text-[var(--text-muted)]';

            return (
              <div
                key={row.promptId}
                className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
              >
                {/* Prompt + sample dots */}
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-sm font-medium text-[var(--text-primary)]">{row.promptText}</p>

                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label={`Samples for ${row.promptText}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {row.dots.map((dot, idx) => (
                        <button
                          key={dot.answerId}
                          type="button"
                          onClick={() =>
                            onInspectEvidence(
                              `${row.promptText} — Sample #${dot.sampleNumber}`,
                              [dot.answerId],
                              `${dot.engineLabel} · mode: ${dot.mode} · ${
                                dot.mentioned ? 'Brand named' : 'Brand not named'
                              }`
                            )
                          }
                          title={`Sample ${idx + 1} (${dot.engineLabel}, ${dot.mode}): ${
                            dot.mentioned ? 'Brand named' : 'Brand not named'
                          } — click to inspect`}
                          aria-label={`Inspect sample ${idx + 1}: ${
                            dot.mentioned ? 'brand named' : 'brand not named'
                          }, ${dot.engineLabel}, ${dot.mode}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--radius-sm)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <span
                            className={
                              dot.mentioned
                                ? 'h-3 w-3 rounded-full bg-[var(--signal-present)]'
                                : 'h-3 w-3 rounded-full border-2 border-[var(--signal-absent)] bg-transparent'
                            }
                          />
                        </button>
                      ))}
                    </div>

                    <span aria-hidden="true" className="text-xs text-[var(--text-muted)]">
                      ·
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.modesPresent.map((m, idx) => (
                        <span key={m} className="inline-flex items-center gap-1.5">
                          {idx > 0 && (
                            <span aria-hidden="true" className="text-xs text-[var(--text-muted)]">
                              /
                            </span>
                          )}
                          <ModeTag mode={m} />
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Static Rate + Wilson 95% Range + Stability Label (never animated after reveal) */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 lg:shrink-0 lg:justify-end">
                  <div className="text-left lg:text-right">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `Variance evidence — "${row.promptText}"`,
                          row.allAnswerIds,
                          `${formatOfCount(row.mentionRate.successes, row.mentionRate.total)} · 95% range ${formatRangePct(row.mentionWilson)}`
                        )
                      }
                      className="font-mono-data text-sm font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-[var(--border-strong)] underline-offset-4 cursor-pointer"
                    >
                      {formatOfCount(row.mentionRate.successes, row.mentionRate.total)}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `95% Wilson range — "${row.promptText}"`,
                          row.allAnswerIds,
                          `${formatRangePct(row.mentionWilson)} ${formatRangeDecimal(row.mentionWilson)}`
                        )
                      }
                      className="font-mono-data block text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                    >
                      95% range: {formatRangePct(row.mentionWilson)}{' '}
                      <span className="text-[var(--text-muted)]">
                        {formatRangeDecimal(row.mentionWilson)}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        `${row.stabilityDisplay} stability — "${row.promptText}"`,
                        row.allAnswerIds,
                        `${row.dots.length} ${row.dots.length === 1 ? 'sample' : 'samples'} analyzed`
                      )
                    }
                    className={`font-mono-data min-w-[92px] text-left lg:text-right text-xs font-medium hover:underline cursor-pointer ${stabilityTone}`}
                  >
                    {row.stability === 'too_few'
                      ? `Too few (n=${row.dots.length})`
                      : row.stabilityDisplay}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

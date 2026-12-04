import { AlertTriangle, CheckCircle2, Play } from 'lucide-react';
import { formatOfCount, formatRangePct } from '../../analysis/dashboard.ts';
import type { RealityCheckReport } from '../../analysis/variance.ts';
import { ModeTag } from './ModeTag.tsx';

interface RealityCheckPanelProps {
  report: RealityCheckReport;
  onGoToRun: () => void;
  onGoToAnswers: () => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

export function RealityCheckPanel({
  report,
  onGoToRun,
  onGoToAnswers,
  onInspectEvidence,
}: RealityCheckPanelProps) {
  return (
    <section
      aria-labelledby="reality-check-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5"
    >
      <div className="flex flex-col justify-between gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-start">
        <div>
          <h2
            id="reality-check-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            Reality Check (live API vs. pasted chat)
          </h2>
          <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-[var(--text-muted)]">
            Compares automated live runs (<ModeTag mode="live_web" /> /{' '}
            <ModeTag mode="model_memory" />) against real chat answers (<ModeTag mode="pasted" />)
            on the same prompt using the majority rule (brand named in at least half of samples per
            mode).
          </p>
        </div>

        {report.eligibleCount > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {report.driftedCount === 0 ? (
              <CheckCircle2 className="h-4 w-4 text-[var(--signal-present)]" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[var(--signal-caution)]" aria-hidden="true" />
            )}
            <button
              type="button"
              onClick={() =>
                onInspectEvidence(
                  `Reality Check — all ${report.eligibleCount} compared prompts`,
                  report.allComparedAnswerIds,
                  report.driftStatement
                )
              }
              className="font-mono-data text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer"
            >
              {report.agreedCount} of {report.eligibleCount} agreed
            </button>
          </div>
        )}
      </div>

      {report.eligibleCount === 0 ? (
        <div className="space-y-4">
          <p className="max-w-[66ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            No prompt currently has both live answers and pasted real-chat answers. Once at least one
            prompt has answers in both modes, Reality Check will measure how often live results
            agree with real chat answers and list every disagreement.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onGoToRun}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run live checks</span>
            </button>
            <button
              type="button"
              onClick={onGoToAnswers}
              className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
            >
              Add pasted chat answers
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Explicit drift statement + clickable summary counts */}
          <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Live results drifted from real chat answers on{' '}
              <button
                type="button"
                onClick={() =>
                  onInspectEvidence(
                    `Reality Check drift (${report.driftedCount} of ${report.eligibleCount} prompts)`,
                    report.disagreementAnswerIds.length > 0
                      ? report.disagreementAnswerIds
                      : report.allComparedAnswerIds,
                    report.driftStatement
                  )
                }
                className="font-mono-data text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
              >
                {report.driftedCount} of {report.eligibleCount}{' '}
                {report.eligibleCount === 1 ? 'prompt' : 'prompts'}
              </button>
            </p>

            <dl className="mt-4 grid grid-cols-1 gap-4 border-t border-[var(--border-hairline)] pt-3.5 sm:grid-cols-3 text-xs">
              <div>
                <dt className="text-[var(--text-muted)]">Agreed on brand named</dt>
                <dd className="mt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        `Reality Check agreements (${report.agreedCount} of ${report.eligibleCount} prompts)`,
                        report.agreedAnswerIds.length > 0
                          ? report.agreedAnswerIds
                          : report.allComparedAnswerIds,
                        `95% Wilson range ${formatRangePct(report.agreementWilson)}`
                      )
                    }
                    className="font-mono-data text-sm font-medium text-[var(--signal-present)] hover:underline underline-offset-4 cursor-pointer"
                  >
                    {report.agreedCount} of {report.eligibleCount}{' '}
                    {report.eligibleCount === 1 ? 'prompt' : 'prompts'}
                  </button>
                  <p className="font-mono-data mt-0.5 text-[11px] text-[var(--text-muted)]">
                    95% range: {formatRangePct(report.agreementWilson)}
                  </p>
                </dd>
              </div>

              <div>
                <dt className="text-[var(--text-muted)]">Disagreements (drift)</dt>
                <dd className="mt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        `Reality Check disagreements (${report.driftedCount} of ${report.eligibleCount} prompts)`,
                        report.disagreementAnswerIds.length > 0
                          ? report.disagreementAnswerIds
                          : report.allComparedAnswerIds
                      )
                    }
                    className={`font-mono-data text-sm font-medium hover:underline underline-offset-4 cursor-pointer ${
                      report.driftedCount > 0
                        ? 'text-[var(--signal-caution)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {report.driftedCount} of {report.eligibleCount}{' '}
                    {report.eligibleCount === 1 ? 'prompt' : 'prompts'}
                  </button>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Majority verdict differed between live and pasted
                  </p>
                </dd>
              </div>

              <div>
                <dt className="text-[var(--text-muted)]">Raw answers compared</dt>
                <dd className="mt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        `All Reality Check evidence (${report.allComparedAnswerIds.length} answers)`,
                        report.allComparedAnswerIds
                      )
                    }
                    className="font-mono-data text-sm font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer"
                  >
                    {report.allComparedAnswerIds.length}{' '}
                    {report.allComparedAnswerIds.length === 1 ? 'answer' : 'answers'}
                  </button>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Across {report.eligibleCount} dual-mode{' '}
                    {report.eligibleCount === 1 ? 'prompt' : 'prompts'}
                  </p>
                </dd>
              </div>
            </dl>
          </div>

          {/* Disagreements list */}
          {report.disagreements.length === 0 ? (
            <p className="text-xs text-[var(--signal-present)]">
              Live and pasted answers agreed on the majority brand-named verdict across all{' '}
              <span className="font-mono-data">{report.eligibleCount}</span> compared{' '}
              {report.eligibleCount === 1 ? 'prompt' : 'prompts'}.
            </p>
          ) : (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Disagreements ({report.disagreements.length})
              </h3>
              <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                      <th className="px-3.5 py-2.5 font-medium">Prompt</th>
                      <th className="px-3.5 py-2.5 font-medium whitespace-nowrap">Live verdict</th>
                      <th className="px-3.5 py-2.5 font-medium whitespace-nowrap">
                        Pasted chat verdict
                      </th>
                      <th className="px-3.5 py-2.5 text-right font-medium whitespace-nowrap">
                        Evidence
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {report.disagreements.map((row) => (
                      <tr
                        key={row.promptId}
                        className="align-top hover:bg-[var(--bg-subtle)]/50 transition-colors duration-150"
                      >
                        <td className="max-w-[300px] px-3.5 py-3 font-medium text-[var(--text-primary)]">
                          {row.promptText}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onInspectEvidence(
                                `Live answers — "${row.promptText}"`,
                                row.liveAnswerIds,
                                `${formatOfCount(row.liveRate.successes, row.liveRate.total)} · majority: ${
                                  row.liveMajorityNamed ? 'Brand named' : 'Not named'
                                }`
                              )
                            }
                            className="text-left hover:text-[var(--accent)] cursor-pointer"
                          >
                            <span
                              className={`font-mono-data block font-medium ${
                                row.liveMajorityNamed
                                  ? 'text-[var(--signal-present)]'
                                  : 'text-[var(--signal-absent)]'
                              }`}
                            >
                              {row.liveMajorityNamed ? 'Brand named' : 'Not named'} (
                              {row.liveRate.successes}/{row.liveRate.total})
                            </span>
                            <span className="mt-0.5 inline-flex items-center gap-1">
                              {row.liveModesPresent.map((m, idx) => (
                                <span key={m} className="inline-flex items-center gap-1">
                                  {idx > 0 && <span aria-hidden="true">/</span>}
                                  <ModeTag mode={m} />
                                </span>
                              ))}
                            </span>
                          </button>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onInspectEvidence(
                                `Pasted answers — "${row.promptText}"`,
                                row.pastedAnswerIds,
                                `${formatOfCount(row.pastedRate.successes, row.pastedRate.total)} · majority: ${
                                  row.pastedMajorityNamed ? 'Brand named' : 'Not named'
                                }`
                              )
                            }
                            className="text-left hover:text-[var(--accent)] cursor-pointer"
                          >
                            <span
                              className={`font-mono-data block font-medium ${
                                row.pastedMajorityNamed
                                  ? 'text-[var(--signal-present)]'
                                  : 'text-[var(--signal-absent)]'
                              }`}
                            >
                              {row.pastedMajorityNamed ? 'Brand named' : 'Not named'} (
                              {row.pastedRate.successes}/{row.pastedRate.total})
                            </span>
                            <span className="mt-0.5 block">
                              <ModeTag mode="pasted" />
                            </span>
                          </button>
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onInspectEvidence(
                                `Drift comparison — "${row.promptText}"`,
                                row.allAnswerIds,
                                `Live ${row.liveRate.successes}/${row.liveRate.total} vs Pasted ${row.pastedRate.successes}/${row.pastedRate.total}`
                              )
                            }
                            className="font-mono-data font-medium text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                          >
                            Compare {row.allAnswerIds.length}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

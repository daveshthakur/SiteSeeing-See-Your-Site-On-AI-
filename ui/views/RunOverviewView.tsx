import { useMemo, useState } from 'react';
import { ArrowUpRight, ClipboardPaste, Plus, Trash2 } from 'lucide-react';
import { detectGaps } from '../../analysis/gaps.ts';
import { formatRawCount, summarizeRun } from '../../analysis/summarize.ts';
import type {
  AnswerMode,
  AuditRun,
  BrandProfile,
  FixAction,
  PromptItem,
  VisibilityGap,
} from '../../analysis/types.ts';
import { HonestLimitsBanner } from '../components/HonestLimitsBanner.tsx';
import { MetricRow } from '../components/MetricRow.tsx';
import { ModeTag } from '../components/ModeTag.tsx';

interface RunOverviewViewProps {
  brand: BrandProfile | null;
  prompts: PromptItem[];
  runs: AuditRun[];
  activeRunId: string | null;
  fixes: FixAction[];
  onSelectRun: (runId: string) => void;
  onGoToSetup: () => void;
  onOpenNewRun: () => void;
  onOpenPaste: (run: AuditRun, promptId?: string) => void;
  onInspectEvidence: (run: AuditRun, title: string, answerIds: string[]) => void;
  onCreateFixFromGap: (gap: VisibilityGap) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export function RunOverviewView({
  brand,
  prompts,
  runs,
  activeRunId,
  fixes,
  onSelectRun,
  onGoToSetup,
  onOpenNewRun,
  onOpenPaste,
  onInspectEvidence,
  onCreateFixFromGap,
  onDeleteRun,
}: RunOverviewViewProps) {
  const [modeFilter, setModeFilter] = useState<'all' | AnswerMode>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [creatingGapId, setCreatingGapId] = useState<string | null>(null);

  const activeRun = useMemo(
    () => runs.find((r) => r.id === activeRunId) ?? runs[0] ?? null,
    [runs, activeRunId]
  );

  const summary = useMemo(() => {
    if (!activeRun) return null;
    return summarizeRun(activeRun, modeFilter === 'all' ? undefined : modeFilter);
  }, [activeRun, modeFilter]);

  const gaps = useMemo(() => {
    if (!activeRun || !summary) return [];
    const fullSummary = modeFilter === 'all' ? summary : summarizeRun(activeRun);
    return detectGaps(activeRun, fullSummary);
  }, [activeRun, summary, modeFilter]);

  const trackedGapIds = useMemo(
    () => new Set(fixes.map((f) => f.gapId).filter(Boolean)),
    [fixes]
  );

  // Zero-state when brand or prompts not yet configured
  if (!brand || prompts.length === 0) {
    return (
      <div className="space-y-8">
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 sm:p-10">
          <p className="font-mono-data text-xs text-[var(--accent)]">Evidence-first visibility analysis</p>
          <h1 className="font-display mt-3 max-w-2xl text-3xl font-medium leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl">
            See what AI assistants actually say about your brand—with raw answers, not black-box scores.
          </h1>
          <p className="mt-4 max-w-[66ch] text-[15px] leading-relaxed text-[var(--text-secondary)]">
            SiteSeeing replaces opaque visibility indices with plain-English counts (like{' '}
            <span className="font-mono-data text-[var(--text-primary)]">4 of 5 answers</span>), explicit
            mode tags (<ModeTag mode="live_web" />, <ModeTag mode="model_memory" />,{' '}
            <ModeTag mode="pasted" />), and clickable transcripts behind every figure.
          </p>

          <div className="mt-8 grid grid-cols-1 gap-6 border-t border-[var(--border-hairline)] pt-7 sm:grid-cols-3">
            <div>
              <p className="font-mono-data text-xs text-[var(--text-muted)]">01</p>
              <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                Define brand &amp; prompts
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Add your brand name, domain, competitors, key facts, and up to 15 target prompts (live runs send up to 5 per run).
              </p>
            </div>
            <div>
              <p className="font-mono-data text-xs text-[var(--text-muted)]">02</p>
              <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                Collect verifiable answers
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Run bounded server-side Gemini checks or paste answers directly from ChatGPT, Claude, or Perplexity.
              </p>
            </div>
            <div>
              <p className="font-mono-data text-xs text-[var(--text-muted)]">03</p>
              <h2 className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                Turn gaps into verified fixes
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                Promote concrete visibility gaps into tracked fixes and compare before/after raw counts.
              </p>
            </div>
          </div>

          <div className="mt-8">
            <button
              type="button"
              onClick={onGoToSetup}
              className="min-h-[42px] rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer transition-colors duration-150"
            >
              Configure brand &amp; prompts
            </button>
          </div>
        </section>

        <HonestLimitsBanner />
      </div>
    );
  }

  // Configured brand & prompts, but no runs yet
  if (!activeRun || !summary) {
    return (
      <div className="space-y-8">
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8">
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Ready to audit {brand.name}
          </h1>
          <p className="mt-2 max-w-[66ch] text-sm text-[var(--text-secondary)]">
            You have <span className="font-mono-data text-[var(--text-primary)]">{prompts.length}</span>{' '}
            {prompts.length === 1 ? 'prompt' : 'prompts'} configured. Start a server-side Gemini run
            or create a zero-cost manual-paste run to collect answers from consumer chat apps.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenNewRun}
              className="min-h-[42px] rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              Start first run
            </button>
            <button
              type="button"
              onClick={onGoToSetup}
              className="min-h-[42px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Edit brand &amp; prompts
            </button>
          </div>
        </section>

        <HonestLimitsBanner />
      </div>
    );
  }

  const handleTrackGap = async (gap: VisibilityGap) => {
    setCreatingGapId(gap.id);
    try {
      await onCreateFixFromGap(gap);
    } finally {
      setCreatingGapId(null);
    }
  };

  return (
    <div className="space-y-10">
      {/* Run header & run switcher */}
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
            <span className="font-mono-data">
              {new Date(activeRun.createdAt).toLocaleString()}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-data">
              {activeRun.answers.length}{' '}
              {activeRun.answers.length === 1 ? 'answer' : 'answers'} captured
            </span>
            {summary.byMode.map((m) => (
              <span key={m.mode} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true">·</span>
                <ModeTag mode={m.mode} />
                <span className="font-mono-data">({m.totalAnswers})</span>
              </span>
            ))}
          </div>

          <h1 className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            {activeRun.label}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {runs.length > 1 && (
            <select
              aria-label="Select audit run"
              value={activeRun.id}
              onChange={(e) => {
                setModeFilter('all');
                onSelectRun(e.target.value);
              }}
              className="min-h-[38px] max-w-[240px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} ({r.answers.length})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => onOpenPaste(activeRun)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Paste answer</span>
          </button>

          {confirmDeleteId === activeRun.id ? (
            <div className="inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-surface)] px-2.5 py-1 text-xs">
              <span className="text-[var(--signal-absent)]">Delete run?</span>
              <button
                type="button"
                onClick={async () => {
                  await onDeleteRun(activeRun.id);
                  setConfirmDeleteId(null);
                }}
                className="font-semibold text-[var(--signal-absent)] hover:underline cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(activeRun.id)}
              aria-label="Delete this run"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--signal-absent)] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Mode Filter Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="group"
          aria-label="Filter metrics by answer mode"
          className="inline-flex flex-wrap items-center gap-1 rounded-[var(--radius-md)] bg-[var(--bg-subtle)] p-1"
        >
          <button
            type="button"
            onClick={() => setModeFilter('all')}
            className={`min-h-[34px] rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors duration-150 ${
              modeFilter === 'all'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            All modes ({activeRun.answers.length})
          </button>
          {summary.byMode.map((entry) => (
            <button
              key={entry.mode}
              type="button"
              onClick={() => setModeFilter(entry.mode)}
              className={`font-mono-data min-h-[34px] rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors duration-150 ${
                modeFilter === entry.mode
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {entry.mode} ({entry.totalAnswers})
            </button>
          ))}
        </div>

        {activeRun.answers.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onInspectEvidence(
                activeRun,
                `All captured answers (${summary.totalAnswers})`,
                activeRun.answers
                  .filter((a) => modeFilter === 'all' || a.mode === modeFilter)
                  .map((a) => a.id)
              )
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap"
          >
            <span>Open all {summary.totalAnswers} raw answers</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Honest Limits Banner */}
      <HonestLimitsBanner totalAnswers={summary.totalAnswers} />

      {/* Empty answers notice (e.g. fresh manual-paste run) */}
      {activeRun.answers.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            No answers captured in this run yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[var(--text-secondary)]">
            Paste real responses from ChatGPT, Claude, Perplexity, or Gemini Web for your prompts to
            build an auditable visibility record.
          </p>
          <button
            type="button"
            onClick={() => onOpenPaste(activeRun)}
            className="mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Paste first answer</span>
          </button>
        </section>
      ) : (
        <>
          {/* Evidence-First Raw Counts */}
          <section
            aria-labelledby="evidence-counts-heading"
            className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2"
          >
            <div className="border-b border-[var(--border-hairline)] py-4">
              <h2
                id="evidence-counts-heading"
                className="font-display text-xl font-medium text-[var(--text-primary)]"
              >
                Observed counts
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Click any count to open the exact raw answers behind it. Expand Methodology for rules and denominators.
              </p>
            </div>

            <div>
              {summary.metrics.map((metric) => (
                <MetricRow
                  key={metric.key}
                  metric={metric}
                  onInspect={(title, ids) => onInspectEvidence(activeRun, title, ids)}
                />
              ))}
            </div>
          </section>

          {/* Prompt-by-Prompt Matrix */}
          <section aria-labelledby="prompt-matrix-heading" className="space-y-4">
            <div>
              <h2
                id="prompt-matrix-heading"
                className="font-display text-xl font-medium text-[var(--text-primary)]"
              >
                Prompt-by-prompt evidence
              </h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Compare how often {activeRun.brandSnapshot.name} appeared for each individual buyer question.
              </p>
            </div>

            <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
                    <th className="px-4 py-3 font-medium">Prompt</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">Modes</th>
                    <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Mentioned</th>
                    <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Domain cited</th>
                    <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {summary.byPrompt.map((row) => (
                    <tr
                      key={row.promptId}
                      className="transition-colors duration-150 hover:bg-[var(--bg-subtle)]/50"
                    >
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-[var(--text-primary)]">{row.promptText}</p>
                        <p className="font-mono-data mt-0.5 text-[11px] text-[var(--text-muted)]">
                          {row.intent.replace('_', ' ')}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {row.modesPresent.length === 0 ? (
                          <span className="font-mono-data text-xs text-[var(--text-muted)]">—</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {row.modesPresent.map((m, idx) => (
                              <span key={m} className="inline-flex items-center gap-2">
                                {idx > 0 && (
                                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                                    ·
                                  </span>
                                )}
                                <ModeTag mode={m} />
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="font-mono-data px-4 py-3.5 text-right whitespace-nowrap text-[var(--text-primary)]">
                        {row.totalAnswers > 0
                          ? formatRawCount(row.mentionedCount, row.totalAnswers)
                          : '0 of 0'}
                      </td>
                      <td className="font-mono-data px-4 py-3.5 text-right whitespace-nowrap text-[var(--text-secondary)]">
                        {row.totalAnswers > 0
                          ? formatRawCount(row.ownDomainCitedCount, row.totalAnswers)
                          : '0 of 0'}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {row.answerIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onInspectEvidence(
                                  activeRun,
                                  `"${row.promptText}" (${formatRawCount(row.mentionedCount, row.totalAnswers)} mentioned)`,
                                  row.answerIds
                                )
                              }
                              className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                            >
                              Inspect
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenPaste(activeRun, row.promptId)}
                            className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            + Paste
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Competitor Presence */}
          {summary.competitorCounts.length > 0 && (
            <section aria-labelledby="competitor-counts-heading" className="space-y-4">
              <div>
                <h2
                  id="competitor-counts-heading"
                  className="font-display text-xl font-medium text-[var(--text-primary)]"
                >
                  Competitor mentions in the same answers
                </h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Raw mention counts across the same {summary.totalAnswers}{' '}
                  {summary.totalAnswers === 1 ? 'answer' : 'answers'} in scope.
                </p>
              </div>

              <div className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                {summary.competitorCounts.map((comp) => (
                  <div
                    key={comp.name}
                    className="flex items-center justify-between gap-4 px-5 py-3.5"
                  >
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                      {comp.name}
                    </span>
                    <div className="flex items-center gap-4">
                      <span className="font-mono-data text-sm text-[var(--text-secondary)]">
                        {formatRawCount(comp.mentionedIn, comp.denominator)}
                      </span>
                      {comp.answerIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onInspectEvidence(
                              activeRun,
                              `Answers mentioning ${comp.name} (${formatRawCount(comp.mentionedIn, comp.denominator)})`,
                              comp.answerIds
                            )
                          }
                          className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Inspect
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Detected Visibility Gaps -> Track as Fix */}
          <section aria-labelledby="detected-gaps-heading" className="space-y-4">
            <div>
              <h2
                id="detected-gaps-heading"
                className="font-display text-xl font-medium text-[var(--text-primary)]"
              >
                Observed visibility gaps
              </h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Concrete gaps derived deterministically from this run&apos;s raw answers. Promote any gap into a tracked fix to verify whether your changes work.
              </p>
            </div>

            {gaps.length === 0 ? (
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-secondary)]">
                No gaps flagged for this run under the current deterministic rules.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                {gaps.map((gap) => {
                  const alreadyTracked = trackedGapIds.has(gap.id);
                  return (
                    <div
                      key={gap.id}
                      className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-start"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                          {gap.type.replace(/_/g, ' ')} · {gap.suggestedFixType.replace(/_/g, ' ')}
                        </p>
                        <h3 className="mt-1 font-sans text-sm font-semibold text-[var(--text-primary)]">
                          {gap.headline}
                        </h3>
                        <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-[var(--text-secondary)]">
                          {gap.suggestedAction}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onInspectEvidence(activeRun, gap.headline, gap.evidenceAnswerIds)
                          }
                          className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                        >
                          Evidence ({gap.evidenceAnswerIds.length})
                        </button>

                        <button
                          type="button"
                          disabled={alreadyTracked || creatingGapId === gap.id}
                          onClick={() => handleTrackGap(gap)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {alreadyTracked
                              ? 'Tracked in Fixes'
                              : creatingGapId === gap.id
                                ? 'Adding…'
                                : 'Track as fix'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

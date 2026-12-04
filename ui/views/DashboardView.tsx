import { lazy, Suspense, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, Code2, Sparkles } from 'lucide-react';
import {
  buildDashboardReport,
  formatOfCount,
  formatRangeDecimal,
  formatRangePct,
} from '../../analysis/dashboard.ts';
import type { StabilityLabel } from '../../analysis/engine.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { buildRealityCheck, buildVarianceMeter } from '../../analysis/variance.ts';
import { HonestLimitsBanner } from '../components/HonestLimitsBanner.tsx';
import { ModeTag } from '../components/ModeTag.tsx';
import {
  CountUpNumber,
  ScrollRevealSection,
  ShimmerSkeleton,
  SpotlightCard,
} from '../components/MotionPrimitives.tsx';
import { OverviewHero } from '../components/OverviewHero.tsx';
import { PlainTooltip } from '../components/PlainTooltip.tsx';
import { RealityCheckPanel } from '../components/RealityCheckPanel.tsx';
import { PrimaryActionButton } from '../components/TactileButtons.tsx';
import { VarianceMeterSection } from '../components/VarianceMeterSection.tsx';

const ENABLE_DEV_TOOLS =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEV_TOOLS === 'true';

const LazyAnalysisDebugPanel = ENABLE_DEV_TOOLS
  ? lazy(() =>
      import('../components/AnalysisDebugPanel.tsx').then((m) => ({
        default: m.AnalysisDebugPanel,
      }))
    )
  : null;

interface DashboardViewProps {
  project: SightlineProject;
  isLoading: boolean;
  isMockMode: boolean;
  onGoToSetup: () => void;
  onGoToRun: () => void;
  onGoToAnswers: () => void;
  onGoToMethodology: () => void;
  onLoadMock: () => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

function StabilityText({ value, sampleCount }: { value: StabilityLabel; sampleCount: number }) {
  const tone =
    value === 'consistent'
      ? 'text-[var(--signal-present)]'
      : value === 'mixed'
        ? 'text-[var(--signal-caution)]'
        : 'text-[var(--text-muted)]';

  const label =
    value === 'consistent'
      ? 'consistent'
      : value === 'mixed'
        ? 'mixed'
        : `too_few (n=${sampleCount})`;

  return <span className={`font-mono-data text-xs font-medium whitespace-nowrap ${tone}`}>{label}</span>;
}

export function DashboardView({
  project,
  isLoading,
  isMockMode,
  onGoToSetup,
  onGoToRun,
  onGoToAnswers,
  onGoToMethodology,
  onLoadMock,
  onInspectEvidence,
}: DashboardViewProps) {
  // Hidden by default per Phase 1C requirement
  const [showDevTools, setShowDevTools] = useState(false);

  const report = useMemo(() => buildDashboardReport(project), [project]);
  const varianceRows = useMemo(() => buildVarianceMeter(project), [project]);
  const realityCheck = useMemo(() => buildRealityCheck(project), [project]);

  if (isLoading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard analysis">
        <ShimmerSkeleton className="h-56 w-full rounded-[var(--radius-lg)]" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <ShimmerSkeleton className="h-28 rounded-[var(--radius-lg)]" />
          <ShimmerSkeleton className="h-28 rounded-[var(--radius-lg)]" />
          <ShimmerSkeleton className="h-28 rounded-[var(--radius-lg)]" />
        </div>
        <ShimmerSkeleton className="h-56 w-full rounded-[var(--radius-lg)]" />
      </div>
    );
  }

  const hasSetup = Boolean(project.brand.name && project.prompts.length > 0);

  // Guided Overview empty state: 'Start here' card over a blurred skeleton preview of the dashboard
  if (!hasSetup || report.totalAnswers === 0) {
    return (
      <div className="space-y-8">
        <section
          aria-labelledby="start-here-heading"
          className="relative overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-12 sm:px-8 sm:py-16"
        >
          {/* Blurred skeleton preview of populated dashboard behind the Start here card */}
          <div
            aria-hidden="true"
            className="pointer-events-none select-none blur-[4px] opacity-45 space-y-6"
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { label: 'Overall brand mentioned', val: '15 of 24 answers', range: '43% to 79%' },
                { label: 'Own domain cited', val: '8 of 24 answers', range: '18% to 53%' },
                { label: 'Average first position', val: '#1.6', range: 'Across 15 mentions' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
                >
                  <div className="text-xs text-[var(--text-muted)]">{stat.label}</div>
                  <div className="font-mono-data mt-2 text-xl font-medium text-[var(--text-primary)]">
                    {stat.val}
                  </div>
                  <div className="font-mono-data mt-1 text-[11px] text-[var(--text-secondary)]">
                    {stat.range}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-5 space-y-3">
              <div className="h-4 w-48 rounded bg-[var(--bg-subtle)]" />
              <div className="grid grid-cols-4 gap-4 pt-2">
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
              </div>
              <div className="grid grid-cols-4 gap-4">
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
                <div className="h-3 rounded bg-[var(--bg-subtle)]" />
              </div>
              <div className="flex items-center gap-2 pt-3">
                {[1, 2, 3, 4, 5].map((n) => (
                  <span
                    key={n}
                    className="h-6 w-6 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)]"
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Foreground 'Start here' onboarding card */}
          <div className="absolute inset-0 z-10 flex items-center justify-center p-4 sm:p-6">
            <div className="w-full max-w-lg rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-6 text-center shadow-2xl backdrop-blur-md sm:p-8">
              <p className="font-mono-data text-xs text-[var(--accent)]">Start here</p>
              <h1
                id="start-here-heading"
                className="font-display mt-2 text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl"
              >
                {hasSetup
                  ? `${project.brand.name} is configured — ready for answers`
                  : 'See what AI assistants actually say about your brand'}
              </h1>
              <p className="mx-auto mt-2.5 max-w-[48ch] text-sm leading-relaxed text-[var(--text-secondary)]">
                {hasSetup
                  ? `You have ${project.prompts.length} ${
                      project.prompts.length === 1 ? 'prompt' : 'prompts'
                    } ready. Load sample data to preview every chart now, or run/paste your first answers.`
                  : 'Explore a complete 24-answer sample project in one click, or set up your own brand, competitors, and buyer prompts.'}
              </p>

              <div className="mt-6 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
                <PrimaryActionButton
                  type="button"
                  onClick={onLoadMock}
                  className="w-full sm:w-auto"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Load demo data</span>
                </PrimaryActionButton>

                <button
                  type="button"
                  onClick={hasSetup ? onGoToAnswers : onGoToSetup}
                  className="btn-secondary-draw inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap sm:w-auto"
                >
                  <span>{hasSetup ? 'Add first answers' : 'Set up my brand'}</span>
                  <ArrowRight className="arrow-slide h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                </button>
              </div>

              {hasSetup && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={onGoToRun}
                    className="hover:text-[var(--accent)] underline decoration-dotted underline-offset-2 cursor-pointer"
                  >
                    Run live Gemini checks
                  </button>
                  <button
                    type="button"
                    onClick={onGoToSetup}
                    className="hover:text-[var(--text-primary)] underline decoration-dotted underline-offset-2 cursor-pointer"
                  >
                    Edit brand setup
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        <HonestLimitsBanner />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Overview Hero (Interactive Canvas 2D Particles + 3-Layer Parallax + 3deg Tilt Card) */}
      <OverviewHero
        project={project}
        report={report}
        hasSetup={hasSetup}
        isMockMode={isMockMode}
        onGoToSetup={onGoToSetup}
        onGoToRun={onGoToRun}
        onGoToAnswers={onGoToAnswers}
        onGoToMethodology={onGoToMethodology}
        onLoadMock={onLoadMock}
        onInspectEvidence={onInspectEvidence}
      />

      {/* 4) Plain-English Rule-Based Summary (3 to 5 sentences, no AI) */}
      <ScrollRevealSection ariaLabelledBy="plain-summary-heading" delayMs={40}>
        <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="plain-summary-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              Plain-English summary
            </h2>
            <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
              Rule-based · click any number below to inspect raw answers
            </span>
          </div>

          <p className="mt-3 max-w-[74ch] text-[15px] leading-[1.7] text-[var(--text-primary)]">
            {report.summarySentences.join(' ')}
          </p>

          {/* Top-level clickable counts strip */}
          <dl className="mt-6 grid grid-cols-1 gap-6 border-t border-[var(--border-hairline)] pt-5 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Overall brand mentioned</dt>
              <dd className="mt-1">
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      `Brand mentioned — ${formatOfCount(report.overallMentionRate.successes, report.overallMentionRate.total)}`,
                      report.overallMentionedAnswerIds.length > 0
                        ? report.overallMentionedAnswerIds
                        : report.overallAllAnswerIds,
                      `95% Wilson range ${formatRangePct(report.overallMentionWilson)} ${formatRangeDecimal(report.overallMentionWilson)}`
                    )
                  }
                  className="group inline-flex items-baseline gap-1.5 text-left cursor-pointer"
                >
                  <span className="font-mono-data text-2xl font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors duration-150">
                    <CountUpNumber value={report.overallMentionRate.successes} /> of{' '}
                    {report.overallMentionRate.total}{' '}
                    {report.overallMentionRate.total === 1 ? 'answer' : 'answers'}
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 text-[var(--accent)] opacity-80 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      `Brand mentioned — 95% range ${formatRangePct(report.overallMentionWilson)}`,
                      report.overallAllAnswerIds,
                      `${formatOfCount(report.overallMentionRate.successes, report.overallMentionRate.total)} ${formatRangeDecimal(report.overallMentionWilson)}`
                    )
                  }
                  className="font-mono-data mt-1 block text-left text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    <PlainTooltip
                      label="95% range"
                      explanation="Margin of error (95% range): where the true rate could sit given this sample size."
                    >
                      <span>95% range: {formatRangePct(report.overallMentionWilson)}</span>
                    </PlainTooltip>
                    <span className="text-[var(--text-muted)]">
                      {formatRangeDecimal(report.overallMentionWilson)}
                    </span>
                  </span>
                </button>
                {report.overallMissingAnswerIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        `Brand absent — ${report.overallMissingAnswerIds.length} of ${report.totalAnswers} answers`,
                        report.overallMissingAnswerIds
                      )
                    }
                    className="mt-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] underline decoration-dotted underline-offset-2 cursor-pointer"
                  >
                    Inspect {report.overallMissingAnswerIds.length} absent
                  </button>
                )}
              </dd>
            </div>

            <div>
              <dt className="text-xs text-[var(--text-muted)]">
                Own domain cited ({project.brand.domain || 'domain'})
              </dt>
              <dd className="mt-1">
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      `Own domain cited — ${formatOfCount(report.overallCitedRate.successes, report.overallCitedRate.total)}`,
                      report.overallCitedAnswerIds.length > 0
                        ? report.overallCitedAnswerIds
                        : report.overallAllAnswerIds,
                      `95% Wilson range ${formatRangePct(report.overallCitedWilson)}`
                    )
                  }
                  className="group inline-flex items-baseline gap-1.5 text-left cursor-pointer"
                >
                  <span className="font-mono-data text-2xl font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors duration-150">
                    <CountUpNumber value={report.overallCitedRate.successes} /> of{' '}
                    {report.overallCitedRate.total}{' '}
                    {report.overallCitedRate.total === 1 ? 'answer' : 'answers'}
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 text-[var(--accent)] opacity-80 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      `Own domain cited — 95% range ${formatRangePct(report.overallCitedWilson)}`,
                      report.overallAllAnswerIds,
                      `${formatOfCount(report.overallCitedRate.successes, report.overallCitedRate.total)} ${formatRangeDecimal(report.overallCitedWilson)}`
                    )
                  }
                  className="font-mono-data mt-1 block text-left text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  95% range: {formatRangePct(report.overallCitedWilson)}{' '}
                  <span className="text-[var(--text-muted)]">
                    {formatRangeDecimal(report.overallCitedWilson)}
                  </span>
                </button>
              </dd>
            </div>

            <div>
              <dt className="text-xs text-[var(--text-muted)]">Average first position</dt>
              <dd className="mt-1">
                <button
                  type="button"
                  disabled={report.overallMentionedAnswerIds.length === 0}
                  onClick={() =>
                    onInspectEvidence(
                      `Answers with recorded first position (${report.overallPositionSampleCount})`,
                      report.overallMentionedAnswerIds,
                      '1 = appeared before all tracked competitors'
                    )
                  }
                  className="group inline-flex items-baseline gap-1.5 text-left cursor-pointer disabled:cursor-default"
                >
                  <span className="font-mono-data text-2xl font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors duration-150">
                    {report.overallAvgFirstPosition !== null ? (
                      <CountUpNumber
                        value={report.overallAvgFirstPosition}
                        decimals={1}
                        prefix="#"
                      />
                    ) : (
                      '—'
                    )}
                  </span>
                  {report.overallMentionedAnswerIds.length > 0 && (
                    <ArrowUpRight
                      className="h-4 w-4 text-[var(--accent)] opacity-80 group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  )}
                </button>
                <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
                  {report.overallPositionSampleCount > 0
                    ? `Across ${report.overallPositionSampleCount} ${
                        report.overallPositionSampleCount === 1 ? 'mention' : 'mentions'
                      } (1 = first)`
                    : 'No brand mentions yet'}
                </p>
              </dd>
            </div>
          </dl>
        </SpotlightCard>
      </ScrollRevealSection>

      {/* 1) Per-Engine Mention Rate */}
      <ScrollRevealSection ariaLabelledBy="per-engine-heading" className="space-y-4" delayMs={60}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2
              id="per-engine-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              01. Per-engine mention rate
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Raw mention counts paired with{' '}
              <PlainTooltip
                label="margin of error (95% range)"
                explanation="Margin of error (95% range): computed via the Wilson score interval so small samples stay statistically honest."
              />
              . Click any count to read the raw answers.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToMethodology}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
          >
            How Wilson ranges work →
          </button>
        </div>

        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
                <th className="px-4 py-3 font-medium">Engine</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Mode</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Mentioned</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">95% Wilson range</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Domain cited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {report.byEngine.map((row) => (
                <tr
                  key={row.engineLabel}
                  className="transition-colors duration-150 hover:bg-[var(--bg-subtle)]/50"
                >
                  <td className="px-4 py-3.5 font-medium text-[var(--text-primary)] whitespace-nowrap">
                    {row.engineLabel}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    {row.modesPresent.map((m, i) => (
                      <span key={m} className="inline-flex items-center gap-1.5">
                        {i > 0 && <span aria-hidden="true">·</span>}
                        <ModeTag mode={m} />
                      </span>
                    ))}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${row.engineLabel} — ${formatOfCount(row.mentionRate.successes, row.mentionRate.total)}`,
                          row.allAnswerIds,
                          `Mentioned in ${row.mentionRate.successes}, absent in ${row.missingAnswerIds.length}`
                        )
                      }
                      className="font-mono-data inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-[var(--border-strong)] underline-offset-4 cursor-pointer"
                    >
                      <span>{formatOfCount(row.mentionRate.successes, row.mentionRate.total)}</span>
                    </button>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${row.engineLabel} — 95% range ${formatRangePct(row.mentionWilson)}`,
                          row.allAnswerIds,
                          `${formatOfCount(row.mentionRate.successes, row.mentionRate.total)} (${formatRangeDecimal(row.mentionWilson)})`
                        )
                      }
                      className="font-mono-data text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                    >
                      {formatRangePct(row.mentionWilson)}{' '}
                      <span className="text-[var(--text-muted)]">
                        {formatRangeDecimal(row.mentionWilson)}
                      </span>
                    </button>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${row.engineLabel} — own domain cited (${formatOfCount(row.citedRate.successes, row.citedRate.total)})`,
                          row.citedAnswerIds.length > 0 ? row.citedAnswerIds : row.allAnswerIds
                        )
                      }
                      className="font-mono-data text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer"
                    >
                      {formatOfCount(row.citedRate.successes, row.citedRate.total)}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ScrollRevealSection>

      {/* 2) Competitor Comparison Table */}
      <ScrollRevealSection ariaLabelledBy="competitor-table-heading" className="space-y-4" delayMs={80}>
        <div>
          <h2
            id="competitor-table-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            02. Competitor comparison
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            How often each brand is named across all {report.totalAnswers} answers and its average order of first appearance (1 = named first).
          </p>
        </div>

        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
                <th className="px-4 py-3 font-medium">Brand / Competitor</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Named in</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">95% range</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Avg first position</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Domain cited</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {report.competitors.map((comp) => (
                <tr
                  key={comp.id}
                  className={`transition-colors duration-150 hover:bg-[var(--bg-subtle)]/50 ${
                    comp.isOwnBrand ? 'bg-[var(--accent-soft)]/35' : ''
                  }`}
                >
                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium text-[var(--text-primary)]">{comp.name}</span>
                      {comp.isOwnBrand && (
                        <span className="font-mono-data text-[11px] text-[var(--accent)]">
                          Your brand
                        </span>
                      )}
                    </div>
                    <p className="font-mono-data mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {comp.domain}
                    </p>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${comp.name} mentioned — ${formatOfCount(comp.mentionRate.successes, comp.mentionRate.total)}`,
                          comp.mentionedAnswerIds.length > 0
                            ? comp.mentionedAnswerIds
                            : report.overallAllAnswerIds
                        )
                      }
                      className="font-mono-data font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-[var(--border-strong)] underline-offset-4 cursor-pointer"
                    >
                      {formatOfCount(comp.mentionRate.successes, comp.mentionRate.total)}
                    </button>
                  </td>
                  <td className="font-mono-data px-4 py-3.5 text-right text-xs whitespace-nowrap text-[var(--text-secondary)]">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${comp.name} — 95% range ${formatRangePct(comp.mentionWilson)}`,
                          report.overallAllAnswerIds,
                          `${formatOfCount(comp.mentionRate.successes, comp.mentionRate.total)} ${formatRangeDecimal(comp.mentionWilson)}`
                        )
                      }
                      className="hover:text-[var(--accent)] cursor-pointer"
                    >
                      {formatRangePct(comp.mentionWilson)}
                    </button>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    {comp.avgFirstPosition !== null ? (
                      <button
                        type="button"
                        onClick={() =>
                          onInspectEvidence(
                            `${comp.name} first-position evidence (avg #${comp.avgFirstPosition?.toFixed(1)})`,
                            comp.mentionedAnswerIds,
                            `Averaged across ${comp.positionSampleCount} mentions`
                          )
                        }
                        className="font-mono-data text-xs text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer"
                      >
                        #{comp.avgFirstPosition.toFixed(1)}{' '}
                        <span className="text-[var(--text-muted)]">
                          (n={comp.positionSampleCount})
                        </span>
                      </button>
                    ) : (
                      <span className="font-mono-data text-xs text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `${comp.domain} cited — ${formatOfCount(comp.domainCitedRate.successes, comp.domainCitedRate.total)}`,
                          comp.citedAnswerIds.length > 0
                            ? comp.citedAnswerIds
                            : report.overallAllAnswerIds
                        )
                      }
                      className="font-mono-data text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer"
                    >
                      {formatOfCount(
                        comp.domainCitedRate.successes,
                        comp.domainCitedRate.total
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ScrollRevealSection>

      {/* 3) Prompts Table with Stability & Key Facts Covered */}
      <ScrollRevealSection ariaLabelledBy="prompts-table-heading" className="space-y-4" delayMs={100}>
        <div>
          <h2
            id="prompts-table-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            03. Target prompts, stability &amp; key facts
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Stability requires at least 3 answers per prompt (consistent = all agree, mixed = disagreement, too_few = under 3).
          </p>
        </div>

        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
                <th className="px-4 py-3 font-medium">Prompt</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Mentioned</th>
                <th className="px-4 py-3 text-right font-medium whitespace-nowrap">95% range</th>
                <th className="px-4 py-3 font-medium whitespace-nowrap">Stability</th>
                <th className="px-4 py-3 font-medium">Key facts covered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {report.byPrompt.map((row) => (
                <tr
                  key={row.promptId}
                  className="align-top transition-colors duration-150 hover:bg-[var(--bg-subtle)]/50"
                >
                  <td className="max-w-[320px] px-4 py-3.5">
                    <p className="font-medium text-[var(--text-primary)]">{row.promptText}</p>
                    <p className="font-mono-data mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {row.intent.replace('_', ' ')}
                    </p>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    {row.totalAnswers > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onInspectEvidence(
                            `"${row.promptText}"`,
                            row.allAnswerIds,
                            `${formatOfCount(row.mentionRate.successes, row.mentionRate.total)} · stability: ${row.stability}`
                          )
                        }
                        className="font-mono-data font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-[var(--border-strong)] underline-offset-4 cursor-pointer"
                      >
                        {formatOfCount(row.mentionRate.successes, row.mentionRate.total)}
                      </button>
                    ) : (
                      <span className="font-mono-data text-xs text-[var(--text-muted)]">
                        0 of 0
                      </span>
                    )}
                  </td>
                  <td className="font-mono-data px-4 py-3.5 text-right text-xs whitespace-nowrap text-[var(--text-secondary)]">
                    {row.totalAnswers > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onInspectEvidence(
                            `95% range for "${row.promptText}"`,
                            row.allAnswerIds,
                            `${formatRangePct(row.mentionWilson)} ${formatRangeDecimal(row.mentionWilson)}`
                          )
                        }
                        className="hover:text-[var(--accent)] cursor-pointer"
                      >
                        {formatRangePct(row.mentionWilson)}
                      </button>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      disabled={row.allAnswerIds.length === 0}
                      onClick={() =>
                        onInspectEvidence(
                          `Stability (${row.stability}) — "${row.promptText}"`,
                          row.allAnswerIds
                        )
                      }
                      className="cursor-pointer disabled:cursor-default"
                    >
                      <StabilityText value={row.stability} sampleCount={row.totalAnswers} />
                    </button>
                  </td>
                  <td className="max-w-[280px] px-4 py-3.5 text-xs">
                    {row.totalKeyFacts === 0 ? (
                      <span className="text-[var(--text-muted)]">No key facts set</span>
                    ) : (
                      <div>
                        <button
                          type="button"
                          disabled={row.allAnswerIds.length === 0}
                          onClick={() =>
                            onInspectEvidence(
                              `Key facts (${row.coveredFacts.length} of ${row.totalKeyFacts}) — "${row.promptText}"`,
                              row.factSupportingAnswerIds.length > 0
                                ? row.factSupportingAnswerIds
                                : row.allAnswerIds
                            )
                          }
                          className="font-mono-data font-medium text-[var(--text-primary)] hover:text-[var(--accent)] underline decoration-dotted underline-offset-4 cursor-pointer disabled:no-underline disabled:cursor-default"
                        >
                          {row.coveredFacts.length} of {row.totalKeyFacts} facts
                        </button>
                        {row.coveredFacts.length > 0 && (
                          <p className="mt-1 leading-relaxed text-[var(--text-secondary)]">
                            {row.coveredFacts.join(' · ')}
                          </p>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ScrollRevealSection>

      {/* Phase 3B: Variance Meter per prompt (sample dots, rate + Wilson range, Consistent/Mixed, mode tag) */}
      <ScrollRevealSection delayMs={110}>
        <VarianceMeterSection rows={varianceRows} onInspectEvidence={onInspectEvidence} />
      </ScrollRevealSection>

      {/* Phase 3B: Reality Check (live vs pasted majority agreement & disagreements) */}
      <ScrollRevealSection delayMs={120}>
        <RealityCheckPanel
          report={realityCheck}
          onGoToRun={onGoToRun}
          onGoToAnswers={onGoToAnswers}
          onInspectEvidence={onInspectEvidence}
        />
      </ScrollRevealSection>

      <HonestLimitsBanner totalAnswers={report.totalAnswers} />

      {/* Developer tools toggle (development builds only; tree-shaken out of production) */}
      {ENABLE_DEV_TOOLS && LazyAnalysisDebugPanel && (
        <div className="border-t border-[var(--border-hairline)] pt-5 space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowDevTools((v) => !v)}
              aria-expanded={showDevTools}
              className="inline-flex min-h-[34px] items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Developer tools</span>
              <span className="font-mono-data text-[11px]">
                ({showDevTools ? 'hide' : 'show'})
              </span>
            </button>
          </div>

          {showDevTools && (
            <Suspense fallback={null}>
              <LazyAnalysisDebugPanel project={project} />
            </Suspense>
          )}
        </div>
      )}
    </div>
  );
}

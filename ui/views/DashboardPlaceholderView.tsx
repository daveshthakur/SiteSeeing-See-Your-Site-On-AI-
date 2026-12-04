import { lazy, Suspense } from 'react';
import { MAX_SETUP_PROMPTS } from '../../config/limits.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { HonestLimitsBanner } from '../components/HonestLimitsBanner.tsx';

const ENABLE_DEV_TOOLS =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEV_TOOLS === 'true';

const LazyAnalysisDebugPanel = ENABLE_DEV_TOOLS
  ? lazy(() =>
      import('../components/AnalysisDebugPanel.tsx').then((m) => ({
        default: m.AnalysisDebugPanel,
      }))
    )
  : null;

interface DashboardPlaceholderViewProps {
  project: SightlineProject;
  onGoToSetup: () => void;
  onGoToAnswers: () => void;
}

export function DashboardPlaceholderView({
  project,
  onGoToSetup,
  onGoToAnswers,
}: DashboardPlaceholderViewProps) {
  return (
    <div className="space-y-8">
      <div className="border-b border-[var(--border-hairline)] pb-6">
        <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
          Dashboard
        </h1>
        <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
          Evidence-first counts, mention breakdowns, and gap analysis will appear here in the next
          phase. No sample data or synthetic metrics are shown here.
        </p>
      </div>

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
          Current project inputs (in memory)
        </h2>

        <dl className="mt-5 grid grid-cols-1 gap-6 border-t border-[var(--border-hairline)] pt-5 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Brand</dt>
            <dd className="mt-1 text-base font-medium text-[var(--text-primary)]">
              {project.brand.name || 'Not configured'}
            </dd>
            {project.brand.domain && (
              <p className="font-mono-data mt-0.5 text-xs text-[var(--text-muted)]">
                {project.brand.domain}
              </p>
            )}
          </div>

          <div>
            <dt className="text-xs text-[var(--text-muted)]">Target prompts</dt>
            <dd className="font-mono-data mt-1 text-2xl font-medium text-[var(--text-primary)]">
              {project.prompts.length} of {MAX_SETUP_PROMPTS}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--text-muted)]">Pasted answers collected</dt>
            <dd className="font-mono-data mt-1 text-2xl font-medium text-[var(--text-primary)]">
              {project.answers.length}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[var(--border-hairline)] pt-5">
          <button
            type="button"
            onClick={onGoToSetup}
            className="min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            Edit Setup
          </button>
          <button
            type="button"
            onClick={onGoToAnswers}
            className="min-h-[38px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            Add Pasted Answers
          </button>
        </div>
      </section>

      {ENABLE_DEV_TOOLS && LazyAnalysisDebugPanel && (
        <Suspense fallback={null}>
          <LazyAnalysisDebugPanel project={project} />
        </Suspense>
      )}

      <HonestLimitsBanner totalAnswers={project.answers.length} />
    </div>
  );
}

import { useCallback, useEffect, useRef, type MouseEvent } from 'react';
import { ArrowRight, BookOpen, Play, Sparkles } from 'lucide-react';
import type { AnswerMode, SightlineProject } from '../../analysis/types.ts';
import type { DashboardReport } from '../../analysis/dashboard.ts';
import { formatRangePct } from '../../analysis/dashboard.ts';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { BrandEmblem } from './BrandMark.tsx';
import { ModeTag } from './ModeTag.tsx';
import { CountUpNumber, MagneticButton, SpotlightCard } from './MotionPrimitives.tsx';
import { ParticleFieldCanvas } from './ParticleFieldCanvas.tsx';

interface OverviewHeroProps {
  project: SightlineProject;
  report: DashboardReport;
  hasSetup: boolean;
  isMockMode: boolean;
  onGoToSetup: () => void;
  onGoToRun: () => void;
  onGoToAnswers: () => void;
  onGoToMethodology: () => void;
  onLoadMock: () => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

/**
 * Overview Hero with:
 * - Interactive Canvas 2D particle field (Full mode only)
 * - 3 depth parallax layers (faint grid, soft glow shapes, decorative floating answer cards)
 *   driven by passive scroll + pointermove listeners via translate3d & RAF (<= 8px pointer shift)
 * - Tilting hero card (<= 3deg toward cursor, desktop fine-pointer, Full mode only)
 * - Magnetic primary CTA button + exact, screen-reader-immediate counts
 */
export function OverviewHero({
  project,
  report,
  hasSetup,
  isMockMode,
  onGoToSetup,
  onGoToRun,
  onGoToAnswers,
  onGoToMethodology,
  onLoadMock,
  onInspectEvidence,
}: OverviewHeroProps) {
  const { allowAmbient, isFull } = useMotionPreference();
  const heroRef = useRef<HTMLElement>(null);
  const gridLayerRef = useRef<HTMLDivElement>(null);
  const glowLayerRef = useRef<HTMLDivElement>(null);
  const floatCardsLayerRef = useRef<HTMLDivElement>(null);
  const tiltCardRef = useRef<HTMLDivElement>(null);

  // 3-layer parallax on scroll + subtle pointer shift (<= 8px), Full mode only
  useEffect(() => {
    if (!allowAmbient) {
      if (gridLayerRef.current) gridLayerRef.current.style.transform = '';
      if (glowLayerRef.current) glowLayerRef.current.style.transform = '';
      if (floatCardsLayerRef.current) floatCardsLayerRef.current.style.transform = '';
      return;
    }

    const heroEl = heroRef.current;
    if (!heroEl) return;

    const isTouch =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

    let rafId = 0;
    let pointerNormX = 0;
    let pointerNormY = 0;

    const applyTransforms = () => {
      rafId = 0;
      if (document.hidden) return;
      const rect = heroEl.getBoundingClientRect();
      // Only update while hero is near viewport
      if (rect.bottom < -120 || rect.top > window.innerHeight + 120) return;

      const scrollOffset = Math.max(-200, Math.min(240, -rect.top));

      if (gridLayerRef.current) {
        const y = scrollOffset * 0.08 + pointerNormY * 3;
        const x = pointerNormX * 3;
        gridLayerRef.current.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
      if (glowLayerRef.current) {
        const y = scrollOffset * 0.16 + pointerNormY * 5;
        const x = pointerNormX * 5;
        glowLayerRef.current.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
      if (floatCardsLayerRef.current) {
        const y = scrollOffset * 0.24 + pointerNormY * 8;
        const x = pointerNormX * 8;
        floatCardsLayerRef.current.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      }
    };

    const scheduleFrame = () => {
      if (rafId === 0) {
        rafId = requestAnimationFrame(applyTransforms);
      }
    };

    const onScroll = () => scheduleFrame();
    const onPointerMove = (e: PointerEvent) => {
      if (isTouch || e.pointerType === 'touch') return;
      const rect = heroEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNormX = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
      pointerNormY = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
      scheduleFrame();
    };
    const onPointerLeave = () => {
      pointerNormX = 0;
      pointerNormY = 0;
      scheduleFrame();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    if (!isTouch) {
      heroEl.addEventListener('pointermove', onPointerMove, { passive: true });
      heroEl.addEventListener('pointerleave', onPointerLeave, { passive: true });
    }
    scheduleFrame();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      if (!isTouch) {
        heroEl.removeEventListener('pointermove', onPointerMove);
        heroEl.removeEventListener('pointerleave', onPointerLeave);
      }
    };
  }, [allowAmbient]);

  // Hero card tilts at most 3 degrees toward the cursor (Full mode, desktop fine-pointer only)
  const handleTiltMove = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!isFull) return;
      if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) {
        return;
      }
      const card = tiltCardRef.current;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      const rotY = Math.max(-3, Math.min(3, nx * 3));
      const rotX = Math.max(-3, Math.min(3, -ny * 3));
      card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    },
    [isFull]
  );

  const handleTiltLeave = useCallback(() => {
    const card = tiltCardRef.current;
    if (card) {
      card.style.transform = '';
    }
  }, []);

  const hasAnswers = hasSetup && report.totalAnswers > 0;
  const decorativeModes: AnswerMode[] = ['live_web', 'model_memory'];

  return (
    <section
      ref={heroRef}
      aria-labelledby="overview-hero-heading"
      className="relative overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-8 sm:px-8 sm:py-10"
    >
      {/* Parallax Layer 1: Faint architectural grid */}
      <div
        ref={gridLayerRef}
        aria-hidden="true"
        className="pointer-events-none absolute -inset-6 bg-static-grid opacity-80 will-change-transform"
      />

      {/* Parallax Layer 2: Soft warm & cool glow shapes */}
      <div
        ref={glowLayerRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
      >
        <div
          className="absolute -top-24 -right-20 h-72 w-72 rounded-full blur-3xl opacity-30 dark:opacity-20"
          style={{
            background:
              'radial-gradient(circle, var(--accent) 0%, transparent 70%)',
          }}
        />
        <div
          className="absolute -bottom-28 -left-16 h-64 w-64 rounded-full blur-3xl opacity-20 dark:opacity-15"
          style={{
            background:
              'radial-gradient(circle, var(--competitor-accent) 0%, transparent 72%)',
          }}
        />
      </div>

      {/* Interactive Canvas 2D Particle Field (Full mode only) */}
      <ParticleFieldCanvas containerRef={heroRef} />

      {/* Parallax Layer 3: Decorative floating answer cards (Full mode only, desktop) */}
      {allowAmbient && (
        <div
          ref={floatCardsLayerRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden lg:block will-change-transform"
        >
          <div className="absolute top-6 right-7 w-48 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/75 px-3 py-2 text-[11px] opacity-65 backdrop-blur-[2px]">
            <div className="flex items-center justify-between gap-2">
              <ModeTag mode={decorativeModes[0]} />
              <span className="font-mono-data text-[10px] text-[var(--text-muted)]">#01</span>
            </div>
            <p className="mt-1.5 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
              Cited domain with verified URL
            </p>
          </div>
          <div className="absolute right-12 bottom-6 w-52 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px] opacity-55 backdrop-blur-[2px]">
            <div className="flex items-center justify-between gap-2">
              <ModeTag mode={decorativeModes[1]} />
              <span className="font-mono-data text-[10px] text-[var(--text-muted)]">95% CI</span>
            </div>
            <p className="mt-1.5 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
              Raw count + Wilson interval
            </p>
          </div>
        </div>
      )}

      {/* Hero Foreground Content */}
      <div className="relative z-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
            <span className="font-mono-data font-medium text-[var(--accent)]">
              Evidence-first AI visibility
            </span>
            {hasAnswers && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      `All analyzed answers (${report.totalAnswers})`,
                      report.overallAllAnswerIds
                    )
                  }
                  className="font-mono-data hover:text-[var(--accent)] underline decoration-dotted underline-offset-2 cursor-pointer"
                >
                  {report.totalAnswers} {report.totalAnswers === 1 ? 'answer' : 'answers'} analyzed
                </button>
                {report.modesPresent.map((m) => (
                  <span key={m} className="inline-flex items-center gap-2">
                    <span aria-hidden="true">·</span>
                    <ModeTag mode={m} showPrefix />
                  </span>
                ))}
              </>
            )}
            {isMockMode && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-data text-[var(--accent)]">Mock demo dataset</span>
              </>
            )}
          </div>

          <h1
            id="overview-hero-heading"
            className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
          >
            {hasAnswers
              ? `${project.brand.name} visibility overview`
              : hasSetup
                ? `${project.brand.name} — ready for answers`
                : 'See what AI assistants actually say about your brand'}
          </h1>

          <p className="max-w-[62ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            {hasAnswers
              ? 'Every count below traces directly to raw saved answers with explicit mode provenance and 95% Wilson ranges. Click any number to inspect the exact text.'
              : hasSetup
                ? `You have ${project.prompts.length} target ${project.prompts.length === 1 ? 'prompt' : 'prompts'} configured. Run capped live Gemini Flash checks or paste real consumer chat answers to populate every table and range.`
                : 'SiteSeeing replaces opaque scores with transparent mention counts, 95% Wilson ranges, variance checks, and verifiable raw evidence. Configure your brand or load Mock Mode to explore.'}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {!hasSetup ? (
              <>
                <MagneticButton
                  type="button"
                  onClick={onGoToSetup}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                >
                  <span>Configure Setup</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </MagneticButton>
                <button
                  type="button"
                  onClick={onLoadMock}
                  className="ui-btn-lift inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]/90 px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>Load Demo (Mock Mode)</span>
                </button>
              </>
            ) : !hasAnswers ? (
              <>
                <MagneticButton
                  type="button"
                  onClick={onGoToRun}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Run Live Checks</span>
                </MagneticButton>
                <button
                  type="button"
                  onClick={onGoToAnswers}
                  className="ui-btn-lift min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]/90 px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  Add Pasted Answers
                </button>
                <button
                  type="button"
                  onClick={onLoadMock}
                  className="ui-btn-lift inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/80 px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>Load Demo</span>
                </button>
              </>
            ) : (
              <>
                <MagneticButton
                  type="button"
                  onClick={onGoToRun}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Run live</span>
                </MagneticButton>
                <button
                  type="button"
                  onClick={onGoToAnswers}
                  className="ui-btn-lift min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]/90 px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  Add answer
                </button>
                <button
                  type="button"
                  onClick={onGoToMethodology}
                  className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/80 px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Methodology</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Interactive Tilting Hero Card (tilts <= 3deg toward cursor in Full mode) */}
        <div className="lg:col-span-5">
          <div
            ref={tiltCardRef}
            onMouseMove={handleTiltMove}
            onMouseLeave={handleTiltLeave}
            style={{
              transition: isFull
                ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
                : undefined,
            }}
            className="will-change-transform"
          >
            <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-strong)]/70 bg-[var(--bg-canvas)]/92 p-5 shadow-sm backdrop-blur-[2px]">
              {hasAnswers ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                    <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                      Snapshot · {project.brand.domain || project.brand.name}
                    </span>
                    <ModeTag mode={report.modesPresent[0] ?? 'pasted'} />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `Brand mentioned — ${report.overallMentionRate.successes} of ${report.overallMentionRate.total} answers`,
                          report.overallMentionedAnswerIds.length > 0
                            ? report.overallMentionedAnswerIds
                            : report.overallAllAnswerIds
                        )
                      }
                      className="group text-left cursor-pointer"
                    >
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        Brand mentioned
                      </span>
                      <span className="font-mono-data mt-1 block text-xl font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors duration-150">
                        <CountUpNumber value={report.overallMentionRate.successes} /> of{' '}
                        {report.overallMentionRate.total}
                      </span>
                      <span className="font-mono-data text-[11px] text-[var(--text-secondary)]">
                        {formatRangePct(report.overallMentionWilson)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          `Own domain cited — ${report.overallCitedRate.successes} of ${report.overallCitedRate.total} answers`,
                          report.overallCitedAnswerIds.length > 0
                            ? report.overallCitedAnswerIds
                            : report.overallAllAnswerIds
                        )
                      }
                      className="group text-left cursor-pointer"
                    >
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        Domain cited
                      </span>
                      <span className="font-mono-data mt-1 block text-xl font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors duration-150">
                        <CountUpNumber value={report.overallCitedRate.successes} /> of{' '}
                        {report.overallCitedRate.total}
                      </span>
                      <span className="font-mono-data text-[11px] text-[var(--text-secondary)]">
                        {formatRangePct(report.overallCitedWilson)}
                      </span>
                    </button>
                  </div>

                  <p className="border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    Every figure opens the Evidence Drawer with highlighted brand and competitor mentions.
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BrandEmblem size={36} />
                      <div className="min-w-0">
                        <span className="block font-display text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                          SiteSeeing
                        </span>
                        <span className="block font-mono-data text-[11px] text-[var(--text-muted)]">
                          How SiteSeeing measures
                        </span>
                      </div>
                    </div>
                    <ModeTag mode="live_web" />
                  </div>
                  <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
                    <li className="flex items-start justify-between gap-3">
                      <span>Raw mention counts</span>
                      <span className="font-mono-data text-[var(--text-primary)]">k of n + 95% CI</span>
                    </li>
                    <li className="flex items-start justify-between gap-3">
                      <span>Provenance tags</span>
                      <span className="font-mono-data text-[var(--text-primary)]">always visible</span>
                    </li>
                    <li className="flex items-start justify-between gap-3">
                      <span>Evidence audit</span>
                      <span className="font-mono-data text-[var(--text-primary)]">1-click drawer</span>
                    </li>
                  </ul>
                  <p className="border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)]">
                    No opaque 0–100 visibility scores. Every claim links straight to raw saved text.
                  </p>
                </div>
              )}
            </SpotlightCard>
          </div>
        </div>
      </div>
    </section>
  );
}
